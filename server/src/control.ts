import koffi from "koffi";
import type { Server } from "socket.io";

interface Point {
  x: number;
  y: number;
}

type MouseButton = "left" | "right";
type MouseAction = "down" | "up" | "click";

koffi.struct("POINT", { x: "long", y: "long" });
const user32 = koffi.load("user32.dll");

const SetCursorPos = user32.func("int SetCursorPos(int x, int y)");
const GetCursorPos = user32.func("int GetCursorPos(_Out_ POINT *lpPoint)");
const GetSystemMetrics = user32.func("int GetSystemMetrics(int nIndex)");
const mouse_event = user32.func(
  "void mouse_event(uint32 dwFlags, int32 dx, int32 dy, int32 dwData, uintptr_t dwExtraInfo)",
);
const keybd_event = user32.func(
  "void keybd_event(uint8 bVk, uint8 bScan, uint32 dwFlags, uintptr_t dwExtraInfo)",
);

const MOUSE_FLAGS: Record<MouseButton, { down: number; up: number }> = {
  left: { down: 0x0002, up: 0x0004 },
  right: { down: 0x0008, up: 0x0010 },
};

const MOUSEEVENTF_WHEEL = 0x0800;
const KEYEVENTF_KEYUP = 0x0002;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function getScreenBounds(): { width: number; height: number } {
  return {
    width: Math.max(1, GetSystemMetrics(0) as number),
    height: Math.max(1, GetSystemMetrics(1) as number),
  };
}

function moveAbsolute(nx: number, ny: number): void {
  const { width, height } = getScreenBounds();
  const x = Math.round(clamp(nx, 0, 1) * (width - 1));
  const y = Math.round(clamp(ny, 0, 1) * (height - 1));
  SetCursorPos(x, y);
}

function moveRelative(dx: number, dy: number): void {
  const pos: Point = { x: 0, y: 0 };
  if (!GetCursorPos(pos)) return;
  const { width, height } = getScreenBounds();
  SetCursorPos(
    clamp(Math.round(pos.x + dx), 0, width - 1),
    clamp(Math.round(pos.y + dy), 0, height - 1),
  );
}

function mouseClick(button: MouseButton, action: MouseAction): void {
  const flags = MOUSE_FLAGS[button];
  if (!flags) return;
  if (action === "down" || action === "click") {
    mouse_event(flags.down, 0, 0, 0, 0);
  }
  if (action === "up" || action === "click") {
    mouse_event(flags.up, 0, 0, 0, 0);
  }
}

function mouseScroll(deltaY: number): void {
  mouse_event(MOUSEEVENTF_WHEEL, 0, 0, Math.round(deltaY), 0);
}

function sendKey(vk: number): void {
  const code = clamp(Math.round(vk), 0, 255);
  keybd_event(code, 0, 0, 0);
  keybd_event(code, 0, KEYEVENTF_KEYUP, 0);
}

export function registerControlHandlers(io: Server): void {
  let hostId: string | null = null;
  let controllerId: string | null = null;
  let pendingRequestId: string | null = null;

  const emitState = () => {
    io.emit("control:state", { hostId, controllerId, pendingRequestId });
  };

  io.on("connection", (socket) => {
    socket.on("role:register", (payload: { role?: string }) => {
      if (payload?.role !== "host" && payload?.role !== "guest") return;
      if (payload.role === "host") {
        hostId = socket.id;
        if (!controllerId) controllerId = socket.id;
      }
      emitState();
    });

    socket.on("control:request", () => {
      if (socket.id === controllerId) return;
      pendingRequestId = socket.id;
      emitState();
    });

    socket.on("control:respond", (payload: { accept?: boolean }) => {
      if (socket.id !== controllerId && socket.id !== hostId) return;
      if (payload?.accept && pendingRequestId) {
        controllerId = pendingRequestId;
      }
      pendingRequestId = null;
      emitState();
    });

    socket.on("control:takeback", () => {
      if (socket.id !== hostId) return;
      controllerId = hostId;
      pendingRequestId = null;
      emitState();
    });

    socket.on("input:move", (p: { nx: number; ny: number }) => {
      if (socket.id !== controllerId) return;
      moveAbsolute(p.nx, p.ny);
    });

    socket.on("input:delta", (p: { dx: number; dy: number }) => {
      if (socket.id !== controllerId) return;
      moveRelative(p.dx, p.dy);
    });

    socket.on("input:click", (p: { button: MouseButton; action: MouseAction }) => {
      if (socket.id !== controllerId) return;
      mouseClick(p.button, p.action);
    });

    socket.on("input:scroll", (p: { deltaY: number }) => {
      if (socket.id !== controllerId) return;
      mouseScroll(p.deltaY);
    });

    socket.on("input:key", (p: { vk: number }) => {
      if (socket.id !== controllerId) return;
      sendKey(p.vk);
    });

    socket.on("disconnect", () => {
      let changed = false;
      if (hostId === socket.id) {
        hostId = null;
        changed = true;
      }
      if (controllerId === socket.id) {
        controllerId = hostId;
        changed = true;
      }
      if (pendingRequestId === socket.id) {
        pendingRequestId = null;
        changed = true;
      }
      if (changed) emitState();
    });
  });
}
