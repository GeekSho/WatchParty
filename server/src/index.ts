import "dotenv/config";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import { registerChatHandlers, registerChatRoutes } from "./chat.js";
import {
  clearRoomControl,
  emitControlStateToSocket,
  handleViewerLeaveControl,
  registerControlHandlers,
} from "./control.js";

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

const SUPABASE_URL = requireEnv("SUPABASE_URL").replace(/\/+$/, "");
const SUPABASE_PUBLISHABLE_KEY = requireEnv("SUPABASE_PUBLISHABLE_KEY");

const MAX_VIEWERS = 5;
const MAX_ROOM_ID_LEN = 128;
const STREAM_TOKEN_PREFIX = "flero_st.";
const STREAM_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

function signStreamToken(userId: string, roomId: string): string | null {
  const secret = process.env.STREAM_TOKEN_SECRET?.trim();
  if (!secret) return null;
  const payloadB64 = Buffer.from(
    JSON.stringify({ userId, roomId, exp: Date.now() + STREAM_TOKEN_TTL_MS }),
  ).toString("base64url");
  const sig = createHmac("sha256", secret).update(payloadB64).digest("base64url");
  return `${STREAM_TOKEN_PREFIX}${payloadB64}.${sig}`;
}

function verifyStreamToken(token: string): { userId: string; roomId: string } | null {
  const secret = process.env.STREAM_TOKEN_SECRET?.trim();
  if (!secret || !token.startsWith(STREAM_TOKEN_PREFIX)) return null;

  const parts = token.slice(STREAM_TOKEN_PREFIX.length).split(".");
  if (parts.length !== 2) return null;

  const [payloadB64, sig] = parts;
  const expectedBuf = Buffer.from(
    createHmac("sha256", secret).update(payloadB64).digest("base64url"),
  );
  const actualBuf = Buffer.from(sig);
  if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    const { userId, roomId, exp } = parsed as Record<string, unknown>;
    if (typeof userId !== "string" || !userId || typeof roomId !== "string" || !roomId) return null;
    if (typeof exp !== "number" || Date.now() >= exp) return null;
    return { userId, roomId };
  } catch {
    return null;
  }
}

const DEFAULT_ORIGINS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

const ALLOWED_ORIGIN_LIST = new Set([
  ...DEFAULT_ORIGINS,
  ...(process.env.CLIENT_ORIGIN || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
]);

const corsOrigin = (
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
) => {
  callback(
    null,
    !origin || origin.startsWith("chrome-extension://") || ALLOWED_ORIGIN_LIST.has(origin),
  );
};

const app = express();
app.use(cors({ origin: corsOrigin, allowedHeaders: ["Content-Type", "Authorization"] }));
app.use(express.json());

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: corsOrigin },
});

interface SupabaseUserResponse {
  id?: unknown;
  email?: unknown;
}

interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const DEFAULT_STUN_SERVERS: IceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
];

const ICE_CACHE_TTL_MS = 5 * 60 * 1000;
let iceCache: { servers: IceServer[]; expiresAt: number } | null = null;

async function fetchIceServers(): Promise<IceServer[]> {
  if (iceCache && Date.now() < iceCache.expiresAt) return iceCache.servers;

  const domain = process.env.METERED_TURN_DOMAIN?.trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  const apiKey = process.env.METERED_TURN_API_KEY?.trim();
  if (!domain || !apiKey) return DEFAULT_STUN_SERVERS;

  try {
    const res = await fetch(
      `https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`,
      { signal: AbortSignal.timeout(4000) },
    );
    if (!res.ok) {
      console.warn(`[ice] Metered credentials request failed: HTTP ${res.status}`);
      return DEFAULT_STUN_SERVERS;
    }

    const data: unknown = await res.json();
    if (!Array.isArray(data) || data.length === 0) {
      console.warn("[ice] Metered credentials response was not a non-empty array");
      return DEFAULT_STUN_SERVERS;
    }

    const servers: IceServer[] = [...DEFAULT_STUN_SERVERS, ...(data as IceServer[])];
    iceCache = { servers, expiresAt: Date.now() + ICE_CACHE_TTL_MS };
    return servers;
  } catch (err) {
    console.warn(`[ice] Failed to fetch Metered TURN credentials: ${err instanceof Error ? err.message : "unknown error"}`);
    return DEFAULT_STUN_SERVERS;
  }
}

async function verifySupabaseToken(token: string): Promise<{ id: string; email: string } | null> {
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: SUPABASE_PUBLISHABLE_KEY,
      },
    });
    if (!res.ok) return null;

    const user = (await res.json()) as SupabaseUserResponse;
    if (typeof user.id !== "string" || !user.id || typeof user.email !== "string" || !user.email) {
      return null;
    }
    return { id: user.id, email: user.email.toLowerCase() };
  } catch {
    return null;
  }
}

interface RoomStreamState {
  isLive: boolean;
  hostSocketId: string | null;
  hostUserId: string | null;
  viewers: Set<string>;
}

interface PublicStreamState {
  roomId?: string;
  isLive: boolean;
  hostSocketId: string | null;
  hostUserId: string | null;
}

const IDLE_PUBLIC_STATE: PublicStreamState = {
  isLive: false,
  hostSocketId: null,
  hostUserId: null,
};
const HOST_RECONNECT_GRACE_MS = 20_000;
const roomStreamStates = new Map<string, RoomStreamState>();
const hostDisconnectTimers = new Map<string, NodeJS.Timeout>();

function clearHostDisconnectTimer(roomId: string): void {
  const timer = hostDisconnectTimers.get(roomId);
  if (!timer) return;
  clearTimeout(timer);
  hostDisconnectTimers.delete(roomId);
}

function stopRoomStream(io: Server, roomId: string): void {
  roomStreamStates.delete(roomId);
  clearRoomControl(io, roomId);
  io.to(roomId).emit("webrtc:stream-state", { ...IDLE_PUBLIC_STATE, roomId });
  io.to(roomId).emit("webrtc:stop-stream", { roomId });
}

function scheduleHostDisconnect(io: Server, roomId: string, hostSocketId: string): void {
  clearHostDisconnectTimer(roomId);
  const timer = setTimeout(() => {
    hostDisconnectTimers.delete(roomId);
    const current = getRoomStreamState(roomId);
    if (current?.isLive && current.hostSocketId === hostSocketId) {
      stopRoomStream(io, roomId);
    }
  }, HOST_RECONNECT_GRACE_MS);
  hostDisconnectTimers.set(roomId, timer);
}

function countNonHostViewers(io: Server, state: RoomStreamState): number {
  let count = 0;
  for (const id of state.viewers) {
    if (io.sockets.sockets.get(id)?.data.userId !== state.hostUserId) count++;
  }
  return count;
}

function getRoomStreamState(roomId: string): RoomStreamState | null {
  return roomStreamStates.get(roomId) ?? null;
}

function toPublicStreamState(state: RoomStreamState | null, roomId: string): PublicStreamState {
  if (!state?.isLive || !state.hostSocketId) return { ...IDLE_PUBLIC_STATE, roomId };
  return { roomId, isLive: true, hostSocketId: state.hostSocketId, hostUserId: state.hostUserId };
}

function isPeerInRoom(io: Server, roomId: string, senderId: string, targetId: unknown): targetId is string {
  return (
    typeof targetId === "string" &&
    targetId !== senderId &&
    Boolean(io.sockets.adapter.rooms.get(roomId)?.has(targetId))
  );
}

function parseRoomId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= MAX_ROOM_ID_LEN ? trimmed : null;
}

function emitRoomPresence(io: Server, roomId: string): void {
  const members = io.sockets.adapter.rooms.get(roomId);
  if (!members) return;
  const users = new Set<string>();
  for (const sid of members) {
    const uid = io.sockets.sockets.get(sid)?.data.userId;
    if (typeof uid === "string") users.add(uid);
  }
  io.to(roomId).emit("room:presence", { roomId, count: users.size });
}

io.use(async (socket, next) => {
  const token: unknown = socket.handshake.auth?.token;
  if (typeof token !== "string" || !token.trim()) {
    next(new Error("unauthorized"));
    return;
  }

  if (token.startsWith(STREAM_TOKEN_PREFIX)) {
    const parsed = verifyStreamToken(token);
    if (!parsed) {
      next(new Error("Unauthorized"));
      return;
    }
    socket.data.userId = parsed.userId;
    socket.data.email = "broadcaster@stream.local";
    socket.data.streamRoomId = parsed.roomId;
    next();
    return;
  }

  const user = await verifySupabaseToken(token);
  if (!user) {
    next(new Error("unauthorized"));
    return;
  }

  socket.data.userId = user.id;
  socket.data.email = user.email;
  next();
});

registerChatHandlers(io);
registerChatRoutes(app);

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/ice-servers", async (req, res) => {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const isAuthorized = token.startsWith(STREAM_TOKEN_PREFIX)
    ? verifyStreamToken(token) !== null
    : (await verifySupabaseToken(token)) !== null;
  if (!isAuthorized) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const iceServers = await fetchIceServers();
  res.status(200).json({ iceServers });
});

io.on("connection", (socket) => {
  console.log(`[socket] connected: ${socket.id}`);
  registerControlHandlers(io, socket, roomStreamStates);

  const getRoomId = (): string | null =>
    typeof socket.data.roomId === "string" ? socket.data.roomId : null;

  const leaveActiveRoom = (isDisconnect = false) => {
    const prevRoom = getRoomId();
    if (!prevRoom) return;

    const stream = getRoomStreamState(prevRoom);
    if (stream?.isLive && stream.hostSocketId === socket.id) {
      if (isDisconnect) {
        scheduleHostDisconnect(io, prevRoom, socket.id);
      } else {
        clearHostDisconnectTimer(prevRoom);
        stopRoomStream(io, prevRoom);
      }
    } else if (stream?.viewers.delete(socket.id) && stream.hostSocketId) {
      handleViewerLeaveControl(io, prevRoom, socket.id);
      io.to(stream.hostSocketId).emit("webrtc:viewer-left", { viewerSocketId: socket.id });
    }

    socket.to(prevRoom).emit("typing:stop", { roomId: prevRoom, userId: socket.data.userId as string });
    void socket.leave(prevRoom);
    socket.data.roomId = undefined;
    emitRoomPresence(io, prevRoom);
  };

  socket.on("room:join", (payload: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId);
    if (!roomId) return;
    if (socket.data.streamRoomId && roomId !== socket.data.streamRoomId) return;
    if (socket.data.roomId === roomId) {
      emitRoomPresence(io, roomId);
      socket.emit("webrtc:stream-state", toPublicStreamState(getRoomStreamState(roomId), roomId));
      emitControlStateToSocket(socket, roomId);
      return;
    }
    leaveActiveRoom();
    socket.data.roomId = roomId;
    void socket.join(roomId);
    emitRoomPresence(io, roomId);
    socket.emit("webrtc:stream-state", toPublicStreamState(getRoomStreamState(roomId), roomId));
    emitControlStateToSocket(socket, roomId);
  });

  socket.on("room:leave", (payload: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId);
    if (!roomId || socket.data.roomId === roomId) leaveActiveRoom();
  });

  socket.on("webrtc:start-stream", (payload?: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId) ?? getRoomId();
    if (!roomId) return;
    if (socket.data.streamRoomId && roomId !== socket.data.streamRoomId) return;

    const current = getRoomStreamState(roomId);
    if (
      current?.isLive &&
      current.hostSocketId !== socket.id &&
      current.hostUserId !== socket.data.userId
    ) {
      socket.emit("webrtc:stream-rejected", {
        roomId,
        hostSocketId: current.hostSocketId,
        message: "Another user is already streaming in this room.",
      });
      return;
    }

    clearHostDisconnectTimer(roomId);

    if (socket.data.roomId !== roomId) {
      leaveActiveRoom();
      socket.data.roomId = roomId;
      void socket.join(roomId);
      emitRoomPresence(io, roomId);
    }

    const hostUserId = typeof socket.data.userId === "string" ? socket.data.userId : null;
    const isHostReconnect =
      current?.isLive === true && hostUserId !== null && current.hostUserId === hostUserId;
    const nextState: RoomStreamState = isHostReconnect
      ? { ...current, hostSocketId: socket.id }
      : { isLive: true, hostSocketId: socket.id, hostUserId, viewers: new Set() };
    roomStreamStates.set(roomId, nextState);
    console.log(
      `[webrtc] ${isHostReconnect ? "reconnect" : "start"}-stream socket=${socket.id} room=${roomId}`,
    );
    if (hostUserId) {
      const streamToken = signStreamToken(hostUserId, roomId);
      if (streamToken) socket.emit("webrtc:stream-token", { roomId, streamToken });
    }
    io.to(roomId).emit("webrtc:stream-state", toPublicStreamState(nextState, roomId));
    if (isHostReconnect) {
      io.to(roomId).emit("webrtc:host-reconnected", { roomId, hostSocketId: socket.id });
    }
  });

  socket.on("webrtc:stop-stream", (payload?: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId) ?? getRoomId();
    if (!roomId) return;
    const state = getRoomStreamState(roomId);
    if (!state) return;
    const isHost =
      state.hostSocketId === socket.id ||
      (state.hostUserId !== null && state.hostUserId === socket.data.userId);
    if (!isHost) return;
    clearHostDisconnectTimer(roomId);
    stopRoomStream(io, roomId);
  });

  socket.on("webrtc:request-state", (payload?: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId) ?? getRoomId();
    if (!roomId) return;
    const publicState = toPublicStreamState(getRoomStreamState(roomId), roomId);
    console.log(`[webrtc] request-state socket=${socket.id} room=${roomId} isLive=${publicState.isLive}`);
    socket.emit("webrtc:stream-state", publicState);
  });

  socket.on("webrtc:viewer-ready", (payload?: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId) ?? getRoomId();
    const state = roomId ? getRoomStreamState(roomId) : null;
    if (!roomId || !state?.isLive || !state.hostSocketId || state.hostSocketId === socket.id) return;

    const isHostPreview = state.hostUserId !== null && socket.data.userId === state.hostUserId;
    if (!isHostPreview && !state.viewers.has(socket.id) && countNonHostViewers(io, state) >= MAX_VIEWERS) {
      socket.emit("webrtc:room-full", {
        maxViewers: MAX_VIEWERS,
        message: "Room stream is full (max 5 viewers).",
      });
      return;
    }

    state.viewers.add(socket.id);
    console.log("[webrtc] viewer-ready", { viewer: socket.id, host: state.hostSocketId, room: roomId });
    io.to(state.hostSocketId).emit("webrtc:viewer-ready", {
      roomId,
      viewerSocketId: socket.id,
      isHostPreview,
    });
  });

  socket.on("webrtc:offer", (payload: { targetSocketId?: unknown; sdp?: unknown }) => {
    const roomId = getRoomId();
    if (!roomId || payload?.sdp == null) return;
    if (!isPeerInRoom(io, roomId, socket.id, payload.targetSocketId)) return;
    io.to(payload.targetSocketId).emit("webrtc:offer", { fromSocketId: socket.id, sdp: payload.sdp });
  });

  socket.on("webrtc:answer", (payload: { targetSocketId?: unknown; sdp?: unknown }) => {
    const roomId = getRoomId();
    if (!roomId || payload?.sdp == null) return;
    if (!isPeerInRoom(io, roomId, socket.id, payload.targetSocketId)) return;
    io.to(payload.targetSocketId).emit("webrtc:answer", { fromSocketId: socket.id, sdp: payload.sdp });
  });

  socket.on("webrtc:ice-candidate", (payload: { targetSocketId?: unknown; candidate?: unknown }) => {
    const roomId = getRoomId();
    if (!roomId || payload?.candidate == null) return;
    if (!isPeerInRoom(io, roomId, socket.id, payload.targetSocketId)) return;
    io.to(payload.targetSocketId).emit("webrtc:ice-candidate", {
      fromSocketId: socket.id,
      candidate: payload.candidate,
    });
  });

  socket.on("typing:start", (payload: { roomId?: unknown; name?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId);
    if (!roomId || socket.data.roomId !== roomId) return;
    const rawName = typeof payload?.name === "string" ? payload.name.trim() : "";
    const fallback = typeof socket.data.email === "string" ? socket.data.email.split("@")[0] : "Someone";
    socket.to(roomId).emit("typing:start", {
      roomId,
      userId: socket.data.userId as string,
      name: (rawName || fallback).slice(0, 48),
    });
  });

  socket.on("typing:stop", (payload: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId);
    if (!roomId || socket.data.roomId !== roomId) return;
    socket.to(roomId).emit("typing:stop", { roomId, userId: socket.data.userId as string });
  });

  socket.on("disconnect", () => {
    leaveActiveRoom(true);
    console.log(`[socket] disconnected: ${socket.id}`);
  });
});

const port = Number(process.env.PORT) || 3001;

httpServer.listen(port, "0.0.0.0", () => {
  console.log(`[server] listening on http://0.0.0.0:${port}`);
});
