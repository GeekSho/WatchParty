import type { Server, Socket } from "socket.io";

export interface RoomStreamEntry {
  isLive: boolean;
  hostSocketId: string | null;
  hostUserId: string | null;
  viewers: Set<string>;
}

export type RoomStreamLookup = Map<string, RoomStreamEntry>;

export interface PublicControlState {
  roomId: string;
  hostReady: boolean;
  controllerSocketId: string | null;
  controllerName: string | null;
  pendingRequestSocketId: string | null;
  pendingRequestName: string | null;
}

interface RoomControlState {
  hostReady: boolean;
  controllerSocketId: string | null;
  controllerName: string | null;
  pendingRequestSocketId: string | null;
  pendingRequestName: string | null;
}

const VALID_INPUT_KINDS = new Set([
  "move",
  "down",
  "up",
  "wheel",
  "keydown",
  "keyup",
  "text",
]);
const MAX_TEXT_INPUT_LEN = 200;
const MAX_NAME_LEN = 40;
const MAX_ROOM_ID_LEN = 128;

const roomControlStates = new Map<string, RoomControlState>();

function createIdleState(): RoomControlState {
  return {
    hostReady: false,
    controllerSocketId: null,
    controllerName: null,
    pendingRequestSocketId: null,
    pendingRequestName: null,
  };
}

function getOrCreateState(roomId: string): RoomControlState {
  let state = roomControlStates.get(roomId);
  if (!state) {
    state = createIdleState();
    roomControlStates.set(roomId, state);
  }
  return state;
}

function toPublicState(roomId: string, state?: RoomControlState): PublicControlState {
  return {
    roomId,
    hostReady: state?.hostReady ?? false,
    controllerSocketId: state?.controllerSocketId ?? null,
    controllerName: state?.controllerName ?? null,
    pendingRequestSocketId: state?.pendingRequestSocketId ?? null,
    pendingRequestName: state?.pendingRequestName ?? null,
  };
}

function broadcastControlState(io: Server, roomId: string): void {
  io.to(roomId).emit("control:state", toPublicState(roomId, roomControlStates.get(roomId)));
}

function resolveRoomId(socket: Socket, rawRoomId?: unknown): string | null {
  const active = typeof socket.data.roomId === "string" ? socket.data.roomId : null;
  if (!active) return null;
  if (rawRoomId === undefined) return active;
  if (typeof rawRoomId !== "string") return null;
  const trimmed = rawRoomId.trim();
  return trimmed && trimmed.length <= MAX_ROOM_ID_LEN && trimmed === active ? trimmed : null;
}

function isStreamHost(stream: RoomStreamEntry | undefined, socket: Socket): boolean {
  return Boolean(
    stream?.isLive &&
      (stream.hostSocketId === socket.id ||
        (stream.hostUserId !== null && stream.hostUserId === socket.data.userId)),
  );
}

function clearPending(state: RoomControlState): void {
  state.pendingRequestSocketId = null;
  state.pendingRequestName = null;
}

function clearController(state: RoomControlState): void {
  state.controllerSocketId = null;
  state.controllerName = null;
}

export function isValidInput(v: unknown): v is { kind: string } {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const obj = v as { kind?: unknown; text?: unknown };
  if (typeof obj.kind !== "string" || !VALID_INPUT_KINDS.has(obj.kind)) return false;
  if (obj.kind === "text") {
    return typeof obj.text === "string" && obj.text.length > 0 && obj.text.length <= MAX_TEXT_INPUT_LEN;
  }
  return true;
}

export function sanitizeName(v: unknown, fallback: string): string {
  const trimmed = typeof v === "string" ? v.trim() : "";
  return (trimmed || fallback).slice(0, MAX_NAME_LEN);
}

export function emitControlStateToSocket(socket: Socket, roomId: string): void {
  socket.emit("control:state", toPublicState(roomId, roomControlStates.get(roomId)));
}

export function clearRoomControl(io: Server, roomId: string): void {
  roomControlStates.delete(roomId);
  io.to(roomId).emit("control:state", toPublicState(roomId));
}

export function handleViewerLeaveControl(io: Server, roomId: string, socketId: string): void {
  const state = roomControlStates.get(roomId);
  if (!state) return;

  let changed = false;
  if (state.controllerSocketId === socketId) {
    clearController(state);
    changed = true;
  }
  if (state.pendingRequestSocketId === socketId) {
    clearPending(state);
    changed = true;
  }
  if (changed) broadcastControlState(io, roomId);
}

export function registerControlHandlers(
  io: Server,
  socket: Socket,
  roomStreamStates: RoomStreamLookup,
): void {
  socket.on("control:request-state", (payload?: { roomId?: unknown }) => {
    const roomId = resolveRoomId(socket, payload?.roomId);
    if (!roomId) return;
    emitControlStateToSocket(socket, roomId);
  });

  socket.on("control:host-ready", (payload?: { roomId?: unknown; ready?: unknown }) => {
    const roomId = resolveRoomId(socket, payload?.roomId);
    if (!roomId) return;
    const stream = roomStreamStates.get(roomId);
    if (!isStreamHost(stream, socket)) return;

    const state = getOrCreateState(roomId);
    state.hostReady = Boolean(payload?.ready);
    if (!state.hostReady) {
      clearController(state);
      clearPending(state);
    }
    broadcastControlState(io, roomId);
  });

  socket.on("control:request", (payload?: { roomId?: unknown; name?: unknown }) => {
    const roomId = resolveRoomId(socket, payload?.roomId);
    if (!roomId) return;
    const stream = roomStreamStates.get(roomId);
    const state = roomControlStates.get(roomId);
    if (!stream?.isLive || isStreamHost(stream, socket) || !stream.viewers.has(socket.id) || !state?.hostReady) {
      return;
    }
    if (state.controllerSocketId === socket.id || state.pendingRequestSocketId === socket.id) {
      return;
    }

    const email = typeof socket.data.email === "string" ? socket.data.email : "";
    const fallback = email.split("@")[0] || "Viewer";
    state.pendingRequestSocketId = socket.id;
    state.pendingRequestName = sanitizeName(payload?.name, fallback);
    broadcastControlState(io, roomId);
  });

  socket.on("control:respond", (payload?: { roomId?: unknown; accept?: unknown }) => {
    const roomId = resolveRoomId(socket, payload?.roomId);
    if (!roomId) return;
    const stream = roomStreamStates.get(roomId);
    const state = roomControlStates.get(roomId);
    if (!stream || !isStreamHost(stream, socket) || !state?.pendingRequestSocketId) {
      return;
    }

    if (payload?.accept === true && stream.viewers.has(state.pendingRequestSocketId)) {
      state.controllerSocketId = state.pendingRequestSocketId;
      state.controllerName = state.pendingRequestName;
    }
    clearPending(state);
    broadcastControlState(io, roomId);
  });

  socket.on("control:revoke", (payload?: { roomId?: unknown }) => {
    const roomId = resolveRoomId(socket, payload?.roomId);
    if (!roomId) return;
    const stream = roomStreamStates.get(roomId);
    const state = roomControlStates.get(roomId);
    if (!state) return;

    if (isStreamHost(stream, socket)) {
      clearController(state);
      clearPending(state);
      broadcastControlState(io, roomId);
      return;
    }
    if (socket.id === state.controllerSocketId) {
      clearController(state);
      broadcastControlState(io, roomId);
    }
  });

  socket.on("control:input", (payload?: { roomId?: unknown; input?: unknown }) => {
    const roomId = resolveRoomId(socket, payload?.roomId);
    if (!roomId) return;
    const stream = roomStreamStates.get(roomId);
    const state = roomControlStates.get(roomId);
    const input = payload?.input;
    if (!stream?.isLive || !stream.hostSocketId || !state?.hostReady || state.controllerSocketId !== socket.id) {
      return;
    }
    if (!isValidInput(input)) return;

    const hostSocket = io.sockets.sockets.get(stream.hostSocketId);
    if (!hostSocket) return;

    const eventPayload = { fromSocketId: socket.id, input };
    if (input.kind === "move") {
      hostSocket.volatile.emit("control:input", eventPayload);
    } else {
      hostSocket.emit("control:input", eventPayload);
    }
  });
}
