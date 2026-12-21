import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import koffi from "koffi";
import type { Server } from "socket.io";

interface Point {
  x: number;
  y: number;
}

interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface MonitorInfo {
  cbSize: number;
  rcMonitor: Rect;
  rcWork: Rect;
  dwFlags: number;
}

type MouseButton = "left" | "right";
type MouseAction = "down" | "up" | "click";

koffi.struct("POINT", { x: "long", y: "long" });
const RECT = koffi.struct("RECT", {
  left: "long",
  top: "long",
  right: "long",
  bottom: "long",
});
const MONITORINFO = koffi.struct("MONITORINFO", {
  cbSize: "uint32",
  rcMonitor: RECT,
  rcWork: RECT,
  dwFlags: "uint32",
});
const MONITORINFO_SIZE = koffi.sizeof(MONITORINFO);
const MonitorEnumProc = koffi.proto(
  "int __stdcall MonitorEnumProc(void *, void *, void *, intptr_t)",
);

const user32 = koffi.load("user32.dll");

try {
  const SetProcessDpiAwarenessContext = user32.func(
    "int SetProcessDpiAwarenessContext(intptr_t value)",
  );
  SetProcessDpiAwarenessContext(-4);
} catch {
  // Ignore on older Windows builds lacking Per-Monitor V2 DPI awareness
}

const SetCursorPos = user32.func("int SetCursorPos(int x, int y)");
const GetCursorPos = user32.func("int GetCursorPos(_Out_ POINT *lpPoint)");
const GetAsyncKeyState = user32.func("GetAsyncKeyState", "int16", ["int"]);
const GetSystemMetrics = user32.func("int GetSystemMetrics(int nIndex)");
const GetMonitorInfoA = user32.func(
  "int GetMonitorInfoA(void *hMonitor, _Inout_ MONITORINFO *lpmi)",
);
const EnumDisplayMonitors = user32.func("EnumDisplayMonitors", "int", [
  "void *",
  "void *",
  koffi.pointer(MonitorEnumProc),
  "intptr_t",
]);
const mouse_event = user32.func(
  "void mouse_event(uint32 dwFlags, int32 dx, int32 dy, int32 dwData, uintptr_t dwExtraInfo)",
);
const keybd_event = user32.func(
  "void keybd_event(uint8 bVk, uint8 bScan, uint32 dwFlags, uintptr_t dwExtraInfo)",
);

const MOUSEINPUT = koffi.struct("MOUSEINPUT", {
  dx: "int32",
  dy: "int32",
  mouseData: "uint32",
  dwFlags: "uint32",
  time: "uint32",
  dwExtraInfo: "uintptr_t",
});
const KEYBDINPUT = koffi.struct("KEYBDINPUT", {
  wVk: "uint16",
  wScan: "uint16",
  dwFlags: "uint32",
  time: "uint32",
  dwExtraInfo: "uintptr_t",
});
const INPUT_UNION = koffi.union("INPUT_UNION", {
  mi: MOUSEINPUT,
  ki: KEYBDINPUT,
});
const INPUT = koffi.struct("INPUT", {
  type: "uint32",
  u: INPUT_UNION,
});
const INPUT_SIZE = koffi.sizeof(INPUT);

const SendInput = user32.func(
  "uint32 SendInput(uint32 cInputs, INPUT *pInputs, int cbSize)",
);

const MOUSE_FLAGS: Record<MouseButton, { down: number; up: number }> = {
  left: { down: 0x0002, up: 0x0004 },
  right: { down: 0x0008, up: 0x0010 },
};

const MOUSEEVENTF_WHEEL = 0x0800;
const KEYEVENTF_KEYUP = 0x0002;
const KEYEVENTF_UNICODE = 0x0004;
const INPUT_KEYBOARD = 1;
const MAX_TEXT_LEN = 200;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function rectToBounds(rc: Rect): Bounds {
  return { x: rc.left, y: rc.top, w: rc.right - rc.left, h: rc.bottom - rc.top };
}

export function isKeyDown(vk: number): boolean {
  return (GetAsyncKeyState(vk) & 0x8000) !== 0;
}

export function getCursorPos(): Point {
  const pos: Point = { x: 0, y: 0 };
  GetCursorPos(pos);
  return pos;
}

export function setCursorPos(x: number, y: number): void {
  SetCursorPos(x, y);
}

export function getPrimaryBounds(): Bounds {
  let primary: Bounds | null = null;

  EnumDisplayMonitors(
    null,
    null,
    (hMonitor: unknown) => {
      const info: MonitorInfo = {
        cbSize: MONITORINFO_SIZE,
        rcMonitor: { left: 0, top: 0, right: 0, bottom: 0 },
        rcWork: { left: 0, top: 0, right: 0, bottom: 0 },
        dwFlags: 0,
      };
      if (!GetMonitorInfoA(hMonitor, info)) return 1;
      const bounds = rectToBounds(info.rcMonitor);
      if (bounds.x === 0 && bounds.y === 0) {
        primary = bounds;
        return 0;
      }
      return 1;
    },
    0,
  );

  if (primary) return primary;

  return {
    x: 0,
    y: 0,
    w: Math.max(1, GetSystemMetrics(0) as number),
    h: Math.max(1, GetSystemMetrics(1) as number),
  };
}

export function getTargetBounds(): Bounds {
  const envX = Number(process.env.MONITOR_X);
  const envY = Number(process.env.MONITOR_Y);
  const envW = Number(process.env.MONITOR_W);
  const envH = Number(process.env.MONITOR_H);
  if (
    Number.isFinite(envX) &&
    Number.isFinite(envY) &&
    Number.isFinite(envW) &&
    Number.isFinite(envH) &&
    envW > 0 &&
    envH > 0
  ) {
    return { x: envX, y: envY, w: envW, h: envH };
  }

  let secondary: Bounds | null = null;
  let primary: Bounds | null = null;

  EnumDisplayMonitors(
    null,
    null,
    (hMonitor: unknown) => {
      const info: MonitorInfo = {
        cbSize: MONITORINFO_SIZE,
        rcMonitor: { left: 0, top: 0, right: 0, bottom: 0 },
        rcWork: { left: 0, top: 0, right: 0, bottom: 0 },
        dwFlags: 0,
      };
      if (!GetMonitorInfoA(hMonitor, info)) return 1;
      const bounds = rectToBounds(info.rcMonitor);
      if ((info.dwFlags & 1) === 0) {
        secondary = bounds;
        return 0;
      }
      primary = bounds;
      return 1;
    },
    0,
  );

  if (secondary) return secondary;
  if (primary) return primary;

  return {
    x: 0,
    y: 0,
    w: Math.max(1, GetSystemMetrics(0) as number),
    h: Math.max(1, GetSystemMetrics(1) as number),
  };
}

export function moveAbsolute(nx: number, ny: number): void {
  const bounds = getTargetBounds();
  const cx = clamp(nx, 0, 1);
  const cy = clamp(ny, 0, 1);
  const x = bounds.x + Math.round(cx * (bounds.w - 1));
  const y = bounds.y + Math.round(cy * (bounds.h - 1));
  SetCursorPos(x, y);
}

function moveRelative(dx: number, dy: number): void {
  const pos: Point = { x: 0, y: 0 };
  if (!GetCursorPos(pos)) return;
  const bounds = getTargetBounds();
  SetCursorPos(
    clamp(Math.round(pos.x + dx), bounds.x, bounds.x + bounds.w - 1),
    clamp(Math.round(pos.y + dy), bounds.y, bounds.y + bounds.h - 1),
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

function typeText(text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    SendInput(
      1,
      {
        type: INPUT_KEYBOARD,
        u: { ki: { wVk: 0, wScan: code, dwFlags: KEYEVENTF_UNICODE, time: 0, dwExtraInfo: 0 } },
      },
      INPUT_SIZE,
    );
    SendInput(
      1,
      {
        type: INPUT_KEYBOARD,
        u: {
          ki: {
            wVk: 0,
            wScan: code,
            dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
            time: 0,
            dwExtraInfo: 0,
          },
        },
      },
      INPUT_SIZE,
    );
  }
}

let activeHostId: string | null = null;
let activeControllerId: string | null = null;
let activePendingRequestId: string | null = null;
let browserProc: ChildProcess | null = null;

function findBrowserExecutable(): string | null {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function launchDisplay2Browser(): void {
  if (browserProc && browserProc.exitCode === null && !browserProc.killed) return;
  const executable = findBrowserExecutable();
  if (!executable) {
    console.warn("[control] No Chrome/Edge executable found for Display 2 launch.");
    return;
  }

  const bounds = getTargetBounds();
  const profileDir = path.join(os.tmpdir(), "flero-display2-profile");
  const proc = spawn(
    executable,
    [
      `--window-position=${bounds.x},${bounds.y}`,
      `--window-size=${bounds.w},${bounds.h}`,
      "--new-window",
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "about:blank",
    ],
    { detached: true, stdio: "ignore" },
  );
  browserProc = proc;
  proc.once("exit", () => {
    if (browserProc === proc) browserProc = null;
  });
  proc.once("error", (err) => {
    console.warn("[control] Failed to launch Display 2 browser:", err.message);
    if (browserProc === proc) browserProc = null;
  });
  proc.unref();
}

export function getControllerId(): string | null {
  return activeControllerId;
}

function getNormalizedTargetCursor(): { nx: number; ny: number } {
  const bounds = getTargetBounds();
  const pos = getCursorPos();
  const inside =
    pos.x >= bounds.x &&
    pos.x < bounds.x + bounds.w &&
    pos.y >= bounds.y &&
    pos.y < bounds.y + bounds.h;
  if (!inside) return { nx: 0.5, ny: 0.5 };
  return {
    nx: clamp((pos.x - bounds.x) / Math.max(1, bounds.w - 1), 0, 1),
    ny: clamp((pos.y - bounds.y) / Math.max(1, bounds.h - 1), 0, 1),
  };
}

export function reclaimControl(io: Server): void {
  activeControllerId = activeHostId;
  activePendingRequestId = null;
  io.emit("control:state", {
    hostId: activeHostId,
    controllerId: activeControllerId,
    pendingRequestId: activePendingRequestId,
    cursor: getNormalizedTargetCursor(),
  });
}

export function registerControlHandlers(io: Server): void {
  const emitState = () => {
    io.emit("control:state", {
      hostId: activeHostId,
      controllerId: activeControllerId,
      pendingRequestId: activePendingRequestId,
      cursor: getNormalizedTargetCursor(),
    });
  };

  io.on("connection", (socket) => {
    socket.on("role:register", (payload: { role?: string }) => {
      if (payload?.role !== "host" && payload?.role !== "guest") return;
      if (payload.role === "host") {
        activeHostId = socket.id;
        if (!activeControllerId) activeControllerId = socket.id;
      }
      emitState();
    });

    socket.on("control:request", () => {
      if (socket.id === activeControllerId) return;
      activePendingRequestId = socket.id;
      emitState();
    });

    socket.on("control:respond", (payload: { accept?: boolean }) => {
      if (socket.id !== activeControllerId && socket.id !== activeHostId) return;
      if (payload?.accept && activePendingRequestId) {
        activeControllerId = activePendingRequestId;
      }
      activePendingRequestId = null;
      emitState();
    });

    socket.on("control:takeback", () => {
      if (socket.id !== activeHostId) return;
      activeControllerId = activeHostId;
      activePendingRequestId = null;
      emitState();
    });

    socket.on("control:launch-browser", () => {
      if (socket.data.role !== "host" && socket.id !== activeHostId) return;
      launchDisplay2Browser();
    });

    socket.on("input:move", (p: { nx?: number; ny?: number; dx?: number; dy?: number }) => {
      if (socket.id !== activeControllerId) return;
      if (typeof p?.nx === "number" && typeof p?.ny === "number") {
        moveAbsolute(clamp(p.nx, 0, 1), clamp(p.ny, 0, 1));
        return;
      }
      if (typeof p?.dx === "number" && typeof p?.dy === "number") {
        moveRelative(p.dx, p.dy);
      }
    });

    socket.on("input:delta", (p: { dx: number; dy: number }) => {
      if (socket.id !== activeControllerId) return;
      moveRelative(p.dx, p.dy);
    });

    socket.on(
      "input:click",
      (p: { button: MouseButton; action?: MouseAction; nx?: number; ny?: number }) => {
        if (socket.id !== activeControllerId) return;
        if (typeof p?.nx === "number" && typeof p?.ny === "number") {
          moveAbsolute(clamp(p.nx, 0, 1), clamp(p.ny, 0, 1));
        }
        mouseClick(p.button, p.action ?? "click");
      },
    );

    socket.on("input:scroll", (p: { deltaY: number }) => {
      if (socket.id !== activeControllerId) return;
      mouseScroll(p.deltaY);
    });

    socket.on("input:key", (p: { vk: number }) => {
      if (socket.id !== activeControllerId) return;
      sendKey(p.vk);
    });

    socket.on("input:text", (p: { text?: unknown }) => {
      if (socket.id !== activeControllerId) return;
      if (typeof p?.text !== "string" || !p.text) return;
      typeText(p.text.slice(0, MAX_TEXT_LEN));
    });

    socket.on("disconnect", () => {
      let changed = false;
      if (activeHostId === socket.id) {
        activeHostId = null;
        changed = true;
      }
      if (activeControllerId === socket.id) {
        activeControllerId = activeHostId;
        changed = true;
      }
      if (activePendingRequestId === socket.id) {
        activePendingRequestId = null;
        changed = true;
      }
      if (changed) emitState();
    });
  });
}
