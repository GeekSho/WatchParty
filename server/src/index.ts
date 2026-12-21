import "dotenv/config";
import { createServer } from "node:http";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import { connectObs, isObsConnected, setFps } from "./obs.js";
import {
  getControllerId,
  getCursorPos,
  getPrimaryBounds,
  getTargetBounds,
  isKeyDown,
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
  "obs:set-fps",
  "control:respond",
  "control:takeback",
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

let currentFps: 30 | 60 = 30;

function isValidFps(value: unknown): value is 30 | 60 {
  return value === 30 || value === 60;
}

app.get("/health", (_req, res) => {
  res.json({ ok: true, obsConnected: isObsConnected(), fps: currentFps });
});

app.post("/obs/fps", async (req, res) => {
  const fps: unknown = req.body?.fps;
  if (!isValidFps(fps)) {
    res.status(400).json({ ok: false, error: "fps must be 30 or 60" });
    return;
  }

  try {
    const applied = await setFps(fps);
    currentFps = applied;
    io.emit("obs:fps", applied);
    res.json({ ok: true, fps: applied });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, error: message });
  }
});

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
  socket.emit("obs:fps", currentFps);

  const leaveActiveRoom = () => {
    const prevRoom = typeof socket.data.roomId === "string" ? socket.data.roomId : null;
    if (!prevRoom) return;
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
      return;
    }
    leaveActiveRoom();
    socket.data.roomId = roomId;
    void socket.join(roomId);
    emitRoomPresence(io, roomId);
  });

  socket.on("room:leave", (payload: { roomId?: unknown }) => {
    const roomId = parseRoomId(payload?.roomId);
    if (!roomId || socket.data.roomId === roomId) leaveActiveRoom();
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

  socket.on("obs:set-fps", async (payload: { fps?: unknown }) => {
    if (socket.data.role !== "host") return;
    const fps = payload?.fps;
    if (!isValidFps(fps)) return;
    try {
      const applied = await setFps(fps);
      currentFps = applied;
      io.emit("obs:fps", applied);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[obs] failed to set fps: ${message}`);
    }
  });

  socket.on("disconnect", () => {
    leaveActiveRoom();
    if (portalSession?.socketId === socket.id) stopPortal(io);
    console.log(`[socket] disconnected: ${socket.id}`);
  });
});

const port = Number(process.env.PORT) || 3001;

httpServer.listen(port, "0.0.0.0", async () => {
  console.log(`[server] listening on http://0.0.0.0:${port}`);
  await connectObs();
  if (isObsConnected()) {
    try {
      currentFps = await setFps(30);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[obs] failed to default fps to 30: ${message}`);
    }
  }
});
