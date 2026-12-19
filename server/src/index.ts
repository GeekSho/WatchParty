import "dotenv/config";
import { createServer } from "node:http";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import { connectObs, isObsConnected, setFps } from "./obs.js";
import { registerControlHandlers } from "./control.js";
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

io.on("connection", (socket) => {
  console.log(`[socket] connected: ${socket.id}`);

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
    console.log(`[socket] disconnected: ${socket.id}`);
  });
});

const port = Number(process.env.PORT) || 3001;

httpServer.listen(port, "0.0.0.0", async () => {
  console.log(`[server] listening on http://0.0.0.0:${port}`);
  await connectObs();
});
