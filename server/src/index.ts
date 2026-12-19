import "dotenv/config";
import { createServer } from "node:http";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import { connectObs, isObsConnected, setFps } from "./obs.js";
import {
  getControllerId,
  getCursorPos,
  getTargetBounds,
  isKeyDown,
  moveAbsolute,
  registerControlHandlers,
  setCursorPos,
} from "./control.js";
import { registerChatHandlers, registerChatRoutes } from "./chat.js";

const allowedOrigins = (process.env.ALLOWED_ORIGINS || "http://localhost:5173")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const app = express();
app.use(cors({ origin: allowedOrigins }));
app.use(express.json());

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: allowedOrigins },
});

registerControlHandlers(io);
registerChatHandlers(io);
registerChatRoutes(app);

function isValidFps(value: unknown): value is 30 | 60 {
  return value === 30 || value === 60;
}

app.get("/health", (_req, res) => {
  res.json({ ok: true, obsConnected: isObsConnected() });
});

app.post("/obs/fps", async (req, res) => {
  const fps: unknown = req.body?.fps;
  if (!isValidFps(fps)) {
    res.status(400).json({ ok: false, error: "fps must be 30 or 60" });
    return;
  }

  try {
    const applied = await setFps(fps);
    io.emit("obs:fps", applied);
    res.json({ ok: true, fps: applied });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, error: message });
  }
});

const VK_F2 = 0x71;
let portalTimer: NodeJS.Timeout | null = null;
let portalSocketId: string | null = null;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function stopPortal(io: Server, notify = true): void {
  if (portalTimer) {
    clearInterval(portalTimer);
    portalTimer = null;
  }
  const prevId = portalSocketId;
  portalSocketId = null;
  if (notify && prevId) {
    io.to(prevId).emit("portal:state", { active: false });
  }
}

io.on("connection", (socket) => {
  console.log(`[socket] connected: ${socket.id}`);

  socket.on("portal:enter", (payload: { nx?: unknown; ny?: unknown; stageW?: unknown; stageH?: unknown }) => {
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
    portalSocketId = socket.id;
    socket.emit("portal:state", { active: true });

    let lastNx = -1;
    let lastNy = -1;

    portalTimer = setInterval(() => {
      const bounds = getTargetBounds();
      const pos = getCursorPos();
      const curNx = (pos.x - bounds.x) / Math.max(1, bounds.w - 1);
      const curNy = (pos.y - bounds.y) / Math.max(1, bounds.h - 1);

      if (isKeyDown(VK_F2)) {
        stopPortal(io, false);
        setCursorPos(
          Math.round(originX + clamp01(curNx) * stageW),
          Math.round(originY + clamp01(curNy) * stageH),
        );
        socket.emit("portal:state", { active: false });
        return;
      }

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
    if (portalSocketId === socket.id) stopPortal(io);
  });

  socket.on("obs:set-fps", async (payload: { fps?: unknown }) => {
    const fps = payload?.fps;
    if (!isValidFps(fps)) return;
    try {
      const applied = await setFps(fps);
      io.emit("obs:fps", applied);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[obs] failed to set fps: ${message}`);
    }
  });

  socket.on("disconnect", () => {
    if (portalSocketId === socket.id) stopPortal(io);
    console.log(`[socket] disconnected: ${socket.id}`);
  });
});

const port = Number(process.env.PORT) || 3001;

httpServer.listen(port, "0.0.0.0", async () => {
  console.log(`[server] listening on http://0.0.0.0:${port}`);
  await connectObs();
});
