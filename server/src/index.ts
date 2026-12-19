import "dotenv/config";
import { createServer } from "node:http";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import { connectObs, isObsConnected } from "./obs.js";

const app = express();
app.use(cors());
app.use(express.json());

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: "*" },
});

app.get("/health", (_req, res) => {
  res.json({ ok: true, obsConnected: isObsConnected() });
});

io.on("connection", (socket) => {
  console.log(`[socket] connected: ${socket.id}`);

  socket.on("disconnect", () => {
    console.log(`[socket] disconnected: ${socket.id}`);
  });
});

const port = Number(process.env.PORT) || 3001;

httpServer.listen(port, "0.0.0.0", async () => {
  console.log(`[server] listening on http://0.0.0.0:${port}`);
  await connectObs();
});
