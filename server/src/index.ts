import "dotenv/config";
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
  callback(null, !origin || ALLOWED_ORIGIN_LIST.has(origin));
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

interface RoomStreamState {
  isLive: boolean;
  hostSocketId: string | null;
  viewers: Set<string>;
}

interface PublicStreamState {
  isLive: boolean;
  hostSocketId: string | null;
}

const IDLE_PUBLIC_STATE: PublicStreamState = { isLive: false, hostSocketId: null };
const roomStreamStates = new Map<string, RoomStreamState>();

function getRoomStreamState(roomId: string): RoomStreamState | null {
  return roomStreamStates.get(roomId) ?? null;
}

function toPublicStreamState(state: RoomStreamState | null): PublicStreamState {
  if (!state?.isLive || !state.hostSocketId) return IDLE_PUBLIC_STATE;
  return { isLive: true, hostSocketId: state.hostSocketId };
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

    socket.data.userId = user.id;
    socket.data.email = user.email.toLowerCase();
    next();
  } catch {
    next(new Error("unauthorized"));
  }
});

registerChatHandlers(io);
registerChatRoutes(app);

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

io.on("connection", (socket) => {
  console.log(`[socket] connected: ${socket.id}`);
  registerControlHandlers(io, socket, roomStreamStates);

  const getRoomId = (): string | null =>
    typeof socket.data.roomId === "string" ? socket.data.roomId : null;

  const leaveActiveRoom = () => {
    const prevRoom = getRoomId();
    if (!prevRoom) return;

    const stream = getRoomStreamState(prevRoom);
    if (stream?.isLive && stream.hostSocketId === socket.id) {
      roomStreamStates.delete(prevRoom);
      io.to(prevRoom).emit("webrtc:stream-state", IDLE_PUBLIC_STATE);
      clearRoomControl(io, prevRoom);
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
    if (socket.data.roomId === roomId) {
      emitRoomPresence(io, roomId);
      socket.emit("webrtc:stream-state", toPublicStreamState(getRoomStreamState(roomId)));
      emitControlStateToSocket(socket, roomId);
      return;
    }
    leaveActiveRoom();
    socket.data.roomId = roomId;
    void socket.join(roomId);
    emitRoomPresence(io, roomId);
    socket.emit("webrtc:stream-state", toPublicStreamState(getRoomStreamState(roomId)));
    emitControlStateToSocket(socket, roomId);
  });

  socket.on("room:leave", (payload: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId);
    if (!roomId || socket.data.roomId === roomId) leaveActiveRoom();
  });

  socket.on("webrtc:start-stream", (payload?: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId) ?? getRoomId();
    if (!roomId) return;

    const current = getRoomStreamState(roomId);
    if (current?.isLive && current.hostSocketId && current.hostSocketId !== socket.id) {
      socket.emit("webrtc:stream-rejected", {
        roomId,
        hostSocketId: current.hostSocketId,
        message: "Another user is already streaming in this room.",
      });
      return;
    }

    if (socket.data.roomId !== roomId) {
      leaveActiveRoom();
      socket.data.roomId = roomId;
      void socket.join(roomId);
      emitRoomPresence(io, roomId);
    }

    const nextState: RoomStreamState = { isLive: true, hostSocketId: socket.id, viewers: new Set() };
    roomStreamStates.set(roomId, nextState);
    console.log(`[webrtc] start-stream socket=${socket.id} room=${roomId}`);
    io.to(roomId).emit("webrtc:stream-state", toPublicStreamState(nextState));
  });

  socket.on("webrtc:stop-stream", (payload?: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId) ?? getRoomId();
    if (!roomId) return;
    const state = getRoomStreamState(roomId);
    if (!state || state.hostSocketId !== socket.id) return;
    roomStreamStates.delete(roomId);
    io.to(roomId).emit("webrtc:stream-state", IDLE_PUBLIC_STATE);
    clearRoomControl(io, roomId);
  });

  socket.on("webrtc:request-state", (payload?: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId) ?? getRoomId();
    if (!roomId) return;
    const publicState = toPublicStreamState(getRoomStreamState(roomId));
    console.log(`[webrtc] request-state socket=${socket.id} room=${roomId} isLive=${publicState.isLive}`);
    socket.emit("webrtc:stream-state", publicState);
  });

  socket.on("webrtc:viewer-ready", (payload?: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId) ?? getRoomId();
    const state = roomId ? getRoomStreamState(roomId) : null;
    if (!roomId || !state?.isLive || !state.hostSocketId || socket.id === state.hostSocketId) return;

    if (!state.viewers.has(socket.id) && state.viewers.size >= MAX_VIEWERS) {
      socket.emit("webrtc:room-full", {
        maxViewers: MAX_VIEWERS,
        message: "Room stream is full (max 5 viewers).",
      });
      return;
    }

    state.viewers.add(socket.id);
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

  socket.on("disconnect", () => {
    leaveActiveRoom();
    console.log(`[socket] disconnected: ${socket.id}`);
  });
});

const port = Number(process.env.PORT) || 3001;

httpServer.listen(port, "0.0.0.0", () => {
  console.log(`[server] listening on http://0.0.0.0:${port}`);
});
