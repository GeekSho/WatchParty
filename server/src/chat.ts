import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express, { type Express } from "express";
import multer from "multer";
import type { Server } from "socket.io";

type ChatRole = "host" | "guest";
type ChatType = "text" | "gif" | "sticker";

export interface ChatMessage {
  id: string;
  sender: string;
  role: ChatRole;
  type: ChatType;
  content: string;
  ts: number;
}

interface GiphyResponse {
  data?: Array<{
    id: string;
    images?: {
      fixed_width_small?: { url?: string };
      fixed_width?: { url?: string };
    };
  }>;
}

const MAX_MESSAGES = 500;
const MAX_CONTENT_LEN = 1000;
const MAX_FILE_SIZE = 2 * 1024 * 1024;
const ALLOWED_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
const VALID_ROLES = new Set<string>(["host", "guest"]);
const VALID_TYPES = new Set<string>(["text", "gif", "sticker"]);

const STICKERS_DIR = path.resolve(process.cwd(), "uploads/stickers");
fs.mkdirSync(STICKERS_DIR, { recursive: true });

const messages: ChatMessage[] = [];

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, STICKERS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${crypto.randomUUID().slice(0, 8)}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      cb(new Error("Only PNG, JPEG, WEBP, and GIF images are allowed"));
      return;
    }
    cb(null, true);
  },
});

export function registerChatHandlers(io: Server): void {
  io.on("connection", (socket) => {
    socket.emit("chat:history", messages);

    socket.on(
      "chat:send",
      (payload: {
        sender?: unknown;
        role?: unknown;
        type?: unknown;
        content?: unknown;
      }) => {
        if (
          typeof payload?.content !== "string" ||
          typeof payload.role !== "string" ||
          typeof payload.type !== "string" ||
          !VALID_ROLES.has(payload.role) ||
          !VALID_TYPES.has(payload.type)
        ) {
          return;
        }

        const content = payload.content.trim();
        if (!content || content.length > MAX_CONTENT_LEN) return;

        const sender =
          typeof payload.sender === "string" && payload.sender.trim()
            ? payload.sender.trim().slice(0, 64)
            : payload.role;

        const message: ChatMessage = {
          id: crypto.randomUUID(),
          sender,
          role: payload.role as ChatRole,
          type: payload.type as ChatType,
          content,
          ts: Date.now(),
        };

        messages.push(message);
        if (messages.length > MAX_MESSAGES) messages.shift();
        io.emit("chat:message", message);
      },
    );
  });
}

export function registerChatRoutes(app: Express): void {
  app.use("/stickers/files", express.static(STICKERS_DIR));

  app.get("/chat/export", (_req, res) => {
    const text = messages
      .map((m) => `[${new Date(m.ts).toISOString()}] ${m.sender}: ${m.content}`)
      .join("\n");
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="watchparty-chat.txt"',
    );
    res.send(text);
  });

  app.get("/giphy", async (req, res) => {
    const apiKey = process.env.GIPHY_API_KEY;
    if (!apiKey) {
      res.status(503).json({ error: "GIPHY_API_KEY not configured" });
      return;
    }

    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const endpoint = q ? "search" : "trending";
    const params = new URLSearchParams({
      api_key: apiKey,
      limit: "20",
      rating: "pg-13",
    });
    if (q) params.set("q", q);

    try {
      const response = await fetch(
        `https://api.giphy.com/v1/gifs/${endpoint}?${params.toString()}`,
      );
      if (!response.ok) {
        res.status(502).json({ error: "GIPHY request failed" });
        return;
      }
      const body = (await response.json()) as GiphyResponse;
      const items = (body.data ?? []).map((item) => ({
        id: item.id,
        preview: item.images?.fixed_width_small?.url ?? "",
        url: item.images?.fixed_width?.url ?? "",
      }));
      res.json(items);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: message });
    }
  });

  app.get("/stickers", (_req, res) => {
    try {
      const files = fs
        .readdirSync(STICKERS_DIR)
        .map((name) => ({ name, url: `/stickers/files/${name}` }));
      res.json(files);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
    }
  });

  app.post("/stickers", upload.single("sticker"), (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: "Missing sticker file" });
      return;
    }
    res.status(201).json({
      name: req.file.filename,
      url: `/stickers/files/${req.file.filename}`,
    });
  });

  app.delete("/stickers/:name", (req, res) => {
    const raw = Array.isArray(req.params.name)
      ? req.params.name[0]
      : req.params.name;
    const safeName = path.basename(raw ?? "");
    const target = path.join(STICKERS_DIR, safeName);
    if (!safeName || !fs.existsSync(target)) {
      res.status(404).json({ error: "Sticker not found" });
      return;
    }
    fs.unlinkSync(target);
    res.json({ ok: true });
  });
}
