import "dotenv/config";
import { createServer } from "node:http";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import {
  getControllerId,
  getCursorPos,
  getPrimaryBounds,
  getTargetBounds,
  isKeyDown,
  launchDisplay2Browser,
  moveAbsolute,
  reclaimControl,
  registerControlHandlers,
  setCursorPos,
} from "./control.js";
import { registerChatHandlers, registerChatRoutes } from "./chat.js";

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

const SUPABASE_URL = requireEnv("SUPABASE_URL").replace(/\/+$/, "");
const SUPABASE_PUBLISHABLE_KEY = requireEnv("SUPABASE_PUBLISHABLE_KEY");
const HOST_EMAIL = requireEnv("HOST_EMAIL").toLowerCase();

const ALLOWED_ORIGIN_LIST = new Set([
  "https://flero.vercel.app",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "https://desktop-8tsq8ur-1.tailbec3dc.ts.net",
  ...(process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
]);

function isOriginAllowed(origin: string | undefined): boolean {
  return !origin || ALLOWED_ORIGIN_LIST.has(origin);
}

const corsOrigin = (
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
) => {
  callback(null, isOriginAllowed(origin));
};

const app = express();
app.use(cors({ origin: corsOrigin }));
app.use(express.json());

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: corsOrigin },
});

interface SupabaseUserResponse {
  id?: unknown;
  email?: unknown;
}

const HOST_ONLY_EVENTS = new Set([
  "portal:enter",
  "portal:exit",
  "control:respond",
  "control:takeback",
  "control:launch-browser",
]);

io.use(async (socket, next) => {
  const token: unknown = socket.handshake.auth?.token;
  if (typeof token !== "string" || !token.trim()) {
    next(new Error("unauthorized"));
    return;
  }

  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: SUPABASE_PUBLISHABLE_KEY,
      },
    });
    if (!res.ok) {
      next(new Error("unauthorized"));
      return;
    }

    const user = (await res.json()) as SupabaseUserResponse;
    if (typeof user.id !== "string" || !user.id || typeof user.email !== "string" || !user.email) {
      next(new Error("unauthorized"));
      return;
    }

    const email = user.email.toLowerCase();
    socket.data.userId = user.id;
    socket.data.email = email;
    socket.data.role = email === HOST_EMAIL ? "host" : "guest";
    next();
  } catch {
    next(new Error("unauthorized"));
  }
});

io.on("connection", (socket) => {
  socket.use((packet, next) => {
    const event = packet[0];
    if (event === "role:register") {
      packet[1] = { role: socket.data.role };
      next();
      return;
    }
    if (HOST_ONLY_EVENTS.has(event) && socket.data.role !== "host") return;
    next();
  });
});

registerControlHandlers(io);
registerChatHandlers(io);
registerChatRoutes(app);

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

interface RoomStreamState {
  isLive: boolean;
  hostSocketId: string | null;
}

const IDLE_STREAM_STATE: RoomStreamState = { isLive: false, hostSocketId: null };
const roomStreamStates = new Map<string, RoomStreamState>();

function getRoomStreamState(roomId: string): RoomStreamState {
  return roomStreamStates.get(roomId) ?? IDLE_STREAM_STATE;
}

function isPeerInRoom(io: Server, roomId: string, senderId: string, targetId: unknown): targetId is string {
  return (
    typeof targetId === "string" &&
    targetId !== senderId &&
    Boolean(io.sockets.adapter.rooms.get(roomId)?.has(targetId))
  );
}

interface PortalSession {
  socketId: string;
  originX: number;
  originY: number;
  stageW: number;
  stageH: number;
}

const VK_F2 = 0x71;
const MAX_ROOM_ID_LEN = 128;
let portalTimer: NodeJS.Timeout | null = null;
let portalSession: PortalSession | null = null;
let f2WasDown = false;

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

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function stopPortal(io: Server, notify = true): void {
  if (portalTimer) {
    clearInterval(portalTimer);
    portalTimer = null;
  }
  const prevId = portalSession?.socketId ?? null;
  portalSession = null;
  if (notify && prevId) {
    io.to(prevId).emit("portal:state", { active: false });
  }
}

setInterval(() => {
  const down = isKeyDown(VK_F2);
  const pressed = down && !f2WasDown;
  f2WasDown = down;
  if (!pressed) return;

  if (portalSession) {
    const { socketId, originX, originY, stageW, stageH } = portalSession;
    const bounds = getTargetBounds();
    const pos = getCursorPos();
    const curNx = (pos.x - bounds.x) / Math.max(1, bounds.w - 1);
    const curNy = (pos.y - bounds.y) / Math.max(1, bounds.h - 1);
    stopPortal(io, false);
    setCursorPos(
      Math.round(originX + clamp01(curNx) * stageW),
      Math.round(originY + clamp01(curNy) * stageH),
    );
    io.to(socketId).emit("portal:state", { active: false });
    return;
  }

  reclaimControl(io);
  const primary = getPrimaryBounds();
  setCursorPos(
    Math.round(primary.x + primary.w / 2),
    Math.round(primary.y + primary.h / 2),
  );
}, 30);

io.on("connection", (socket) => {
  console.log(`[socket] connected: ${socket.id}`);

  const getRoomId = (): string | null =>
    typeof socket.data.roomId === "string" ? socket.data.roomId : null;

  const leaveActiveRoom = () => {
    const prevRoom = getRoomId();
    if (!prevRoom) return;
    const stream = getRoomStreamState(prevRoom);
    if (stream.isLive && stream.hostSocketId === socket.id) {
      roomStreamStates.delete(prevRoom);
      io.to(prevRoom).emit("webrtc:stream-state", IDLE_STREAM_STATE);
    }
    socket.to(prevRoom).emit("typing:stop", { roomId: prevRoom, userId: socket.data.userId as string });
    void socket.leave(prevRoom);
    socket.data.roomId = undefined;
    emitRoomPresence(io, prevRoom);
  };

  socket.on("room:join", (payload: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId);
    if (!roomId) return;
    if (socket.data.roomId === roomId) {
      emitRoomPresence(io, roomId);
      socket.emit("webrtc:stream-state", getRoomStreamState(roomId));
      return;
    }
    leaveActiveRoom();
    socket.data.roomId = roomId;
    void socket.join(roomId);
    emitRoomPresence(io, roomId);
    socket.emit("webrtc:stream-state", getRoomStreamState(roomId));
  });

  socket.on("room:leave", (payload: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId);
    if (!roomId || socket.data.roomId === roomId) leaveActiveRoom();
  });

  socket.on("webrtc:start-stream", (payload?: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId) ?? getRoomId();
    console.log(`[webrtc] start-stream socket=${socket.id} room=${roomId ?? "none"}`);
    if (!roomId) return;
    if (socket.data.roomId !== roomId) {
      socket.data.roomId = roomId;
      void socket.join(roomId);
    }
    const nextState: RoomStreamState = { isLive: true, hostSocketId: socket.id };
    roomStreamStates.set(roomId, nextState);
    launchDisplay2Browser();
    io.to(roomId).emit("webrtc:stream-state", nextState);
  });

  socket.on("webrtc:stop-stream", (payload?: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId) ?? getRoomId();
    if (!roomId) return;
    const state = getRoomStreamState(roomId);
    if (state.hostSocketId !== socket.id && socket.data.role !== "host") return;
    roomStreamStates.delete(roomId);
    io.to(roomId).emit("webrtc:stream-state", IDLE_STREAM_STATE);
  });

  socket.on("webrtc:request-state", (payload?: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId) ?? getRoomId();
    const state = roomId ? getRoomStreamState(roomId) : IDLE_STREAM_STATE;
    console.log(`[webrtc] request-state socket=${socket.id} room=${roomId ?? "none"} isLive=${state.isLive}`);
    if (!roomId) return;
    socket.emit("webrtc:stream-state", state);
  });

  socket.on("webrtc:viewer-ready", (payload?: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId) ?? getRoomId();
    const state = roomId ? getRoomStreamState(roomId) : IDLE_STREAM_STATE;
    console.log(`[webrtc] viewer-ready socket=${socket.id} room=${roomId ?? "none"} isLive=${state.isLive} host=${state.hostSocketId ?? "none"}`);
    if (!roomId || !state.isLive || !state.hostSocketId || state.hostSocketId === socket.id) return;
    io.to(state.hostSocketId).emit("webrtc:viewer-ready", { viewerSocketId: socket.id });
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

  socket.on("portal:enter", (payload: { nx?: unknown; ny?: unknown; stageW?: unknown; stageH?: unknown }) => {
    if (socket.data.role !== "host") return;
    if (socket.id !== getControllerId()) return;
    const { nx, ny, stageW, stageH } = payload ?? {};
    if (
      typeof nx !== "number" ||
      typeof ny !== "number" ||
      typeof stageW !== "number" ||
      typeof stageH !== "number" ||
      !Number.isFinite(nx) ||
      !Number.isFinite(ny) ||
      !Number.isFinite(stageW) ||
      !Number.isFinite(stageH) ||
      stageW <= 0 ||
      stageH <= 0
    ) {
      return;
    }

    stopPortal(io);
    const entry = getCursorPos();
    const originX = entry.x - nx * stageW;
    const originY = entry.y - ny * stageH;

    moveAbsolute(nx, ny);
    portalSession = { socketId: socket.id, originX, originY, stageW, stageH };
    socket.emit("portal:state", { active: true });

    let lastNx = -1;
    let lastNy = -1;

    portalTimer = setInterval(() => {
      const bounds = getTargetBounds();
      const pos = getCursorPos();
      const curNx = (pos.x - bounds.x) / Math.max(1, bounds.w - 1);
      const curNy = (pos.y - bounds.y) / Math.max(1, bounds.h - 1);

      if (
        pos.x < bounds.x ||
        pos.x >= bounds.x + bounds.w ||
        pos.y < bounds.y ||
        pos.y >= bounds.y + bounds.h
      ) {
        stopPortal(io, false);
        socket.emit("portal:state", { active: false });
        return;
      }

      if (curNx !== lastNx || curNy !== lastNy) {
        lastNx = curNx;
        lastNy = curNy;
        socket.emit("portal:cursor", { nx: curNx, ny: curNy });
      }
    }, 16);
  });

  socket.on("portal:exit", () => {
    if (socket.data.role !== "host") return;
    if (portalSession?.socketId === socket.id) stopPortal(io);
  });

  socket.on("disconnect", () => {
    leaveActiveRoom();
    if (portalSession?.socketId === socket.id) stopPortal(io);
    console.log(`[socket] disconnected: ${socket.id}`);
  });
});

const port = Number(process.env.PORT) || 3001;

httpServer.listen(port, "0.0.0.0", () => {
  console.log(`[server] listening on http://0.0.0.0:${port}`);
});
