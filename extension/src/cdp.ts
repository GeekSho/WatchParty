import type { KeyInputEvent, MouseButton, MouseInputEvent, RemoteInputEvent } from "./types";

type ModifierKey = "Alt" | "Control" | "Meta" | "Shift";
interface Viewport {
  width: number;
  height: number;
}
interface LayoutMetricsResult {
  cssVisualViewport?: { clientWidth: number; clientHeight: number };
  cssLayoutViewport?: { clientWidth: number; clientHeight: number };
}

const CDP_VERSION = "1.3";
const VIEWPORT_TTL_MS = 2000;
const CURSOR_THROTTLE_MS = 33;
const MAX_TEXT_LEN = 200;
const CURSOR_ID = "__flero_cdp_cursor";
const FS_STYLE_ID = "__flero_fs_style";

const FS_STYLE_CSS = [
  'html[data-flero-fs-active="1"],html[data-flero-fs-active="1"] body{overflow:hidden!important}',
  '[data-flero-fs="1"]{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;z-index:2147483640!important;background:#000!important}',
  '[data-flero-fs="1"] .html5-video-container,[data-flero-fs-vwrap="1"]{width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;overflow:visible!important}',
  '[data-flero-fs="1"] video{width:100vw!important;height:100vh!important;min-width:100vw!important;min-height:100vh!important;left:0!important;top:0!important;object-fit:contain!important}',
  '[data-flero-fs-ancestor="1"]{transform:none!important;filter:none!important;perspective:none!important;contain:none!important;overflow:visible!important;z-index:auto!important}',
].join("\n");

const FS_INSTALL_EXPR = `(() => {
  let s = document.getElementById(${JSON.stringify(FS_STYLE_ID)});
  if (!s) {
    s = document.createElement("style");
    s.id = ${JSON.stringify(FS_STYLE_ID)};
    (document.head || document.documentElement)?.appendChild(s);
  }
  s.textContent = ${JSON.stringify(FS_STYLE_CSS)};
  if (window.__fleroFsInstalled) return;
  window.__fleroFsInstalled = true;
  const origReq = Element.prototype.requestFullscreen;
  const origExit = Document.prototype.exitFullscreen;
  let fakeReported = null;
  let fakeVisual = null;
  const emit = (t) => requestAnimationFrame(() => {
    t.dispatchEvent(new Event("fullscreenchange", { bubbles: true }));
    window.dispatchEvent(new Event("resize"));
  });
  const exitFake = () => {
    if (!fakeVisual) return;
    fakeVisual.removeAttribute("data-flero-fs");
    for (const a of ["data-flero-fs-ancestor", "data-flero-fs-vwrap"]) {
      for (const n of document.querySelectorAll("[" + a + '="1"]')) n.removeAttribute(a);
    }
    document.documentElement.removeAttribute("data-flero-fs-active");
    fakeVisual = fakeReported = null;
    emit(document);
  };
  const enterFake = (target) => {
    if (fakeVisual) exitFake();
    const isShell = target === document.documentElement || target === document.body || Boolean(target.matches?.("ytd-app, ytd-watch-flexy"));
    const visual = (isShell ? target.querySelector("#movie_player, .html5-video-player") : null) || target;
    fakeReported = target;
    fakeVisual = visual;
    visual.setAttribute("data-flero-fs", "1");
    for (let vw = visual.querySelector("video")?.parentElement; vw && vw !== visual; vw = vw.parentElement) {
      vw.setAttribute("data-flero-fs-vwrap", "1");
    }
    document.documentElement.setAttribute("data-flero-fs-active", "1");
    for (let p = visual.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      p.setAttribute("data-flero-fs-ancestor", "1");
      if (p === document.body) break;
    }
    emit(target);
  };
  for (const prop of ["fullscreenElement", "webkitFullscreenElement"]) {
    const get = Object.getOwnPropertyDescriptor(Document.prototype, prop)?.get;
    if (typeof get === "function") {
      Object.defineProperty(document, prop, { configurable: true, get() { return fakeReported || get.call(this); } });
    }
  }
  if (typeof origReq === "function") {
    Element.prototype.requestFullscreen = function (opts) {
      try { return Promise.resolve(origReq.call(this, opts)).catch(() => enterFake(this)); }
      catch { enterFake(this); return Promise.resolve(); }
    };
  }
  if (typeof origExit === "function") {
    Document.prototype.exitFullscreen = function () {
      if (fakeVisual) { exitFake(); return Promise.resolve(); }
      return origExit.call(this);
    };
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && fakeVisual) exitFake(); });
})()`;

const CURSOR_PATH = "M0 0 L0 16 L4.5 12.2 L7.6 18.5 L10 17.3 L6.9 11 L13 11 Z";
const CURSOR_INSTALL_EXPR = `(() => {
  if (window.__fleroCur) return;
  const ns = "http://www.w3.org/2000/svg";
  const id = ${JSON.stringify(CURSOR_ID)};
  window.__fleroCur = (x, y, p) => {
    const root = document.fullscreenElement || document.documentElement;
    if (!root) return;
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement("div");
      el.id = id;
      el.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;margin:0;padding:0;will-change:transform;transform-origin:0 0;";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("width", "20");
      svg.setAttribute("height", "20");
      svg.setAttribute("viewBox", "0 0 20 20");
      svg.setAttribute("fill", "none");
      svg.style.display = "block";
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", ${JSON.stringify(CURSOR_PATH)});
      path.setAttribute("fill", "#F2F1EC");
      path.setAttribute("stroke", "#0A0A0B");
      path.setAttribute("stroke-width", "1.4");
      path.setAttribute("stroke-linejoin", "round");
      svg.appendChild(path);
      el.appendChild(svg);
    }
    if (el.parentNode !== root) root.appendChild(el);
    el.style.transform = "translate3d(" + x + "px," + y + "px,0)" + (p ? " scale(0.9)" : "");
  };
})()`;

const BLOCKED_PRIMARY_KEYS = new Set(["w", "l", "t", "n", "q", "r"]);
const BLOCKED_DEVTOOLS_KEYS = new Set(["i", "j", "c"]);
const BUTTON_MASK: Record<MouseButton, number> = { left: 1, right: 2, middle: 4 };
const MODIFIER_META: Record<ModifierKey, { code: string; keyCode: number }> = {
  Alt: { code: "AltLeft", keyCode: 18 },
  Control: { code: "ControlLeft", keyCode: 17 },
  Meta: { code: "MetaLeft", keyCode: 91 },
  Shift: { code: "ShiftLeft", keyCode: 16 },
};

let attachedTabId: number | null = null;
let viewport: Viewport | null = null;
let lastViewportAt = 0;
let streamAspect = 16 / 9;
let cursorReadyTabId: number | null = null;
let lastCursorAt = 0;
let moveInFlight = false;
let pendingMove: { x: number; y: number } | null = null;
let onEventRegistered = false;
const heldModifiers = new Set<ModifierKey>();

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

function mapToViewport(nx: number, ny: number, vp: Viewport, sAspect: number): { x: number; y: number } {
  const tabAspect = vp.width / vp.height;
  let rx = clamp01(nx);
  let ry = clamp01(ny);
  if (tabAspect > sAspect + 0.002) {
    const activeH = sAspect / tabAspect;
    ry = clamp01((ny - (1 - activeH) / 2) / activeH);
  } else if (tabAspect < sAspect - 0.002) {
    const activeW = tabAspect / sAspect;
    rx = clamp01((nx - (1 - activeW) / 2) / activeW);
  }
  return { x: Math.round(rx * vp.width), y: Math.round(ry * vp.height) };
}

function resetSessionRefs(): void {
  attachedTabId = viewport = cursorReadyTabId = pendingMove = null;
  lastViewportAt = lastCursorAt = 0;
  moveInFlight = false;
  heldModifiers.clear();
}

function isBlockedShortcut(input: KeyInputEvent): boolean {
  const key = input.key.toLowerCase();
  const hasPrimary = Boolean(input.ctrlKey || input.metaKey);
  return (
    key === "f12" ||
    Boolean(input.altKey && key === "f4") ||
    (hasPrimary && BLOCKED_PRIMARY_KEYS.has(key)) ||
    Boolean(hasPrimary && input.shiftKey && BLOCKED_DEVTOOLS_KEYS.has(key))
  );
}

const sendCommand = async <T = void>(tabId: number, method: string, params?: object): Promise<T> =>
  (await chrome.debugger.sendCommand({ tabId }, method, params)) as T;

function updateInTabCursor(tabId: number, x: number, y: number, pressed = false, force = false): void {
  const now = Date.now();
  const needsInstall = cursorReadyTabId !== tabId;
  if (!force && !needsInstall && now - lastCursorAt < CURSOR_THROTTLE_MS) return;
  lastCursorAt = now;
  const callExpr = `window.__fleroCur?.(${x},${y},${pressed ? 1 : 0})`;
  cursorReadyTabId = tabId;
  void sendCommand(tabId, "Runtime.evaluate", {
    expression: needsInstall ? `${CURSOR_INSTALL_EXPR};${callExpr}` : callExpr,
    silent: true,
  }).catch(() => {});
}

export function syncDetached(tabId: number): void {
  if (attachedTabId === tabId) resetSessionRefs();
}

async function readInnerViewport(tabId: number): Promise<Viewport | null> {
  try {
    const res = await sendCommand<{ result?: { value?: Partial<Viewport> } }>(tabId, "Runtime.evaluate", {
      expression: "({ width: window.innerWidth, height: window.innerHeight })",
      returnByValue: true,
      silent: true,
    });
    const w = res.result?.value?.width;
    const h = res.result?.value?.height;
    if (typeof w !== "number" || typeof h !== "number" || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      return null;
    }
    return { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) };
  } catch {
    return null;
  }
}

export async function refreshViewport(tabId: number): Promise<Viewport> {
  let next = await readInnerViewport(tabId);
  if (!next) {
    const metrics = await sendCommand<LayoutMetricsResult>(tabId, "Page.getLayoutMetrics");
    const rect = metrics.cssLayoutViewport ?? metrics.cssVisualViewport;
    next = {
      width: Math.max(1, Math.round(rect?.clientWidth ?? 1)),
      height: Math.max(1, Math.round(rect?.clientHeight ?? 1)),
    };
  }
  viewport = next;
  lastViewportAt = Date.now();
  return next;
}

export async function flushModifiers(tabId: number): Promise<void> {
  const keys = Array.from(heldModifiers);
  heldModifiers.clear();
  for (const key of keys) {
    const meta = MODIFIER_META[key];
    await sendCommand(tabId, "Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code: meta.code,
      windowsVirtualKeyCode: meta.keyCode,
      modifiers: 0,
    });
  }
}

export async function detachTab(tabId?: number): Promise<void> {
  const target = tabId ?? attachedTabId;
  if (target === null) return;
  await flushModifiers(target).catch(() => {});
  cursorReadyTabId = null;
  await sendCommand(target, "Runtime.evaluate", {
    expression: `document.getElementById(${JSON.stringify(CURSOR_ID)})?.remove();delete window.__fleroCur`,
    silent: true,
  }).catch(() => {});
  await chrome.debugger.detach({ tabId: target }).catch(() => {});
  syncDetached(target);
}

export async function attachTab(tabId: number, nextStreamAspect?: number): Promise<void> {
  if (attachedTabId !== null) await detachTab(attachedTabId);
  if (typeof nextStreamAspect === "number" && Number.isFinite(nextStreamAspect) && nextStreamAspect > 0) {
    streamAspect = nextStreamAspect;
  }
  if (!onEventRegistered) {
    chrome.debugger.onEvent.addListener((source, method) => {
      if (method === "Page.frameResized" && source.tabId === attachedTabId) {
        void refreshViewport(source.tabId).catch(() => {});
      }
    });
    onEventRegistered = true;
  }
  try {
    await chrome.debugger.attach({ tabId }, CDP_VERSION);
    attachedTabId = tabId;
    await sendCommand(tabId, "Page.enable").catch(() => {});
    await sendCommand(tabId, "Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
      filter: [{ type: "iframe", exclude: false }],
    }).catch(() => {});
    await sendCommand(tabId, "Runtime.evaluate", { expression: FS_INSTALL_EXPR, silent: true }).catch(() => {});
    await refreshViewport(tabId);
  } catch (err) {
    resetSessionRefs();
    throw err;
  }
}

async function flushMoveQueue(tabId: number): Promise<void> {
  if (moveInFlight) return;
  moveInFlight = true;
  try {
    while (pendingMove && attachedTabId === tabId) {
      const next = pendingMove;
      pendingMove = null;
      await sendCommand(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x: next.x, y: next.y });
    }
  } finally {
    moveInFlight = false;
  }
}

async function dispatchMouse(tabId: number, input: MouseInputEvent): Promise<void> {
  let vp = viewport;
  if (!vp) {
    vp = await refreshViewport(tabId);
  } else if (Date.now() - lastViewportAt > VIEWPORT_TTL_MS) {
    lastViewportAt = Date.now();
    void refreshViewport(tabId).catch(() => {});
  }
  const { x, y } = mapToViewport(input.nx, input.ny, vp, streamAspect);
  if (input.kind === "move") {
    pendingMove = { x, y };
    updateInTabCursor(tabId, x, y);
    if (!moveInFlight) await flushMoveQueue(tabId);
    return;
  }
  pendingMove = null;
  updateInTabCursor(tabId, x, y, input.kind === "down", input.kind === "down" || input.kind === "up");
  if (input.kind === "wheel") {
    await sendCommand(tabId, "Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      deltaX: input.deltaX,
      deltaY: input.deltaY,
    });
    return;
  }
  const isDown = input.kind === "down";
  await sendCommand(tabId, "Input.dispatchMouseEvent", {
    type: isDown ? "mousePressed" : "mouseReleased",
    x,
    y,
    button: input.button,
    clickCount: input.clickCount ?? 1,
    buttons: isDown ? BUTTON_MASK[input.button] : 0,
  });
}

async function dispatchKey(tabId: number, input: KeyInputEvent): Promise<void> {
  if (isBlockedShortcut(input)) return;
  if (input.key in MODIFIER_META) {
    const mod = input.key as ModifierKey;
    if (input.kind === "keydown") heldModifiers.add(mod);
    else heldModifiers.delete(mod);
  }
  const modifiers =
    (input.altKey ? 1 : 0) | (input.ctrlKey ? 2 : 0) | (input.metaKey ? 4 : 0) | (input.shiftKey ? 8 : 0);
  const base = { key: input.key, code: input.code, windowsVirtualKeyCode: input.keyCode, modifiers };
  if (input.kind === "keyup") {
    await sendCommand(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...base });
    return;
  }
  const keyDownText = input.key === "Enter" && !input.text ? "\r" : undefined;
  await sendCommand(tabId, "Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    ...base,
    ...(keyDownText ? { text: keyDownText } : {}),
  });
  if (!(input.ctrlKey || input.metaKey || input.altKey) && input.text?.length === 1) {
    await sendCommand(tabId, "Input.dispatchKeyEvent", { type: "char", text: input.text, modifiers });
  }
}

export async function dispatchInput(tabId: number, input: RemoteInputEvent): Promise<void> {
  if (attachedTabId !== tabId) return;
  switch (input.kind) {
    case "text":
      if (typeof input.text === "string" && input.text.length > 0) {
        await sendCommand(tabId, "Input.insertText", { text: input.text.slice(0, MAX_TEXT_LEN) });
      }
      return;
    case "keydown":
    case "keyup":
      await dispatchKey(tabId, input);
      return;
    default:
      await dispatchMouse(tabId, input);
  }
}
