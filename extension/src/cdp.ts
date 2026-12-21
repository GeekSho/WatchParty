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

interface TargetAttachedParams {
  targetInfo?: { url?: string };
}

const CDP_VERSION = "1.3";
const VIEWPORT_TTL_MS = 2000;
const CURSOR_THROTTLE_MS = 33;
const CURSOR_ID = "__flero_cdp_cursor";
const FS_STYLE_ID = "__flero_fs_style";
const FS_STYLE_CSS = [
  'html[data-flero-fs-active="1"], html[data-flero-fs-active="1"] body { overflow: hidden !important; }',
  '[data-flero-fs="1"] { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; max-width: none !important; max-height: none !important; margin: 0 !important; padding: 0 !important; z-index: 2147483640 !important; background: #000 !important; }',
  '[data-flero-fs="1"] .html5-video-container, [data-flero-fs-vwrap="1"] { width: 100vw !important; height: 100vh !important; max-width: none !important; max-height: none !important; overflow: visible !important; }',
  '[data-flero-fs="1"] video { width: 100vw !important; height: 100vh !important; min-width: 100vw !important; min-height: 100vh !important; left: 0 !important; top: 0 !important; object-fit: contain !important; }',
  '[data-flero-fs-ancestor="1"] { transform: none !important; filter: none !important; perspective: none !important; contain: none !important; overflow: visible !important; z-index: auto !important; }',
].join("\n");
const FS_INSTALL_EXPR = `(() => {
  const styleId = ${JSON.stringify(FS_STYLE_ID)};
  let style = document.getElementById(styleId);
  if (!style) {
    style = document.createElement("style");
    style.id = styleId;
    (document.head || document.documentElement)?.appendChild(style);
  }
  style.textContent = ${JSON.stringify(FS_STYLE_CSS)};
  if (window.__fleroFsInstalled) return;
  window.__fleroFsInstalled = true;
  const origReq = Element.prototype.requestFullscreen;
  const origExit = Document.prototype.exitFullscreen;
  const fsDesc = Object.getOwnPropertyDescriptor(Document.prototype, "fullscreenElement");
  const wkDesc = Object.getOwnPropertyDescriptor(Document.prototype, "webkitFullscreenElement");
  let fakeReportedEl = null;
  let fakeVisualEl = null;
  const emit = (target) => {
    requestAnimationFrame(() => {
      target.dispatchEvent(new Event("fullscreenchange", { bubbles: true }));
      window.dispatchEvent(new Event("resize"));
    });
  };
  const exitFakeFs = () => {
    if (!fakeVisualEl) return;
    fakeVisualEl.removeAttribute("data-flero-fs");
    for (const node of document.querySelectorAll('[data-flero-fs-ancestor="1"]')) {
      node.removeAttribute("data-flero-fs-ancestor");
    }
    for (const node of document.querySelectorAll('[data-flero-fs-vwrap="1"]')) {
      node.removeAttribute("data-flero-fs-vwrap");
    }
    document.documentElement.removeAttribute("data-flero-fs-active");
    fakeVisualEl = null;
    fakeReportedEl = null;
    emit(document);
  };
  const enterFakeFs = (target) => {
    if (fakeVisualEl) exitFakeFs();
    const isShell =
      target === document.documentElement ||
      target === document.body ||
      Boolean(target.matches && target.matches("ytd-app, ytd-watch-flexy"));
    const player = isShell ? target.querySelector("#movie_player, .html5-video-player") : null;
    const visual = player || target;
    fakeReportedEl = target;
    fakeVisualEl = visual;
    visual.setAttribute("data-flero-fs", "1");
    const vid = visual.querySelector("video");
    if (vid) {
      let vw = vid.parentElement;
      while (vw && vw !== visual) {
        vw.setAttribute("data-flero-fs-vwrap", "1");
        vw = vw.parentElement;
      }
    }
    document.documentElement.setAttribute("data-flero-fs-active", "1");
    let p = visual.parentElement;
    while (p && p !== document.documentElement) {
      p.setAttribute("data-flero-fs-ancestor", "1");
      if (p === document.body) break;
      p = p.parentElement;
    }
    emit(target);
  };
  const defineFsGetter = (prop, origGet) => {
    if (typeof origGet !== "function") return;
    Object.defineProperty(document, prop, {
      configurable: true,
      get() {
        return fakeReportedEl || origGet.call(this);
      },
    });
  };
  defineFsGetter("fullscreenElement", fsDesc && fsDesc.get);
  defineFsGetter("webkitFullscreenElement", wkDesc && wkDesc.get);
  if (typeof origReq === "function") {
    Element.prototype.requestFullscreen = function (opts) {
      try {
        return Promise.resolve(origReq.call(this, opts)).catch(() => {
          enterFakeFs(this);
        });
      } catch {
        enterFakeFs(this);
        return Promise.resolve();
      }
    };
  }
  if (typeof origExit === "function") {
    Document.prototype.exitFullscreen = function () {
      if (fakeVisualEl) {
        exitFakeFs();
        return Promise.resolve();
      }
      return origExit.call(this);
    };
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && fakeVisualEl) exitFakeFs();
  });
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
const RESTRICTED_PREFIXES = ["chrome://", "chrome-extension://"];

const BUTTON_MASK: Record<MouseButton, number> = {
  left: 1,
  right: 2,
  middle: 4,
};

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
const heldModifiers = new Set<ModifierKey>();
let onEventRegistered = false;

function isModifierKey(key: string): key is ModifierKey {
  return key in MODIFIER_META;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function mapToViewport(nx: number, ny: number, vp: Viewport, sAspect: number): { x: number; y: number } {
  const tabAspect = vp.width / vp.height;
  let rx = clamp01(nx);
  let ry = clamp01(ny);

  if (tabAspect > sAspect + 0.002) {
    const activeH = sAspect / tabAspect;
    const padY = (1 - activeH) / 2;
    ry = clamp01((ny - padY) / activeH);
  } else if (tabAspect < sAspect - 0.002) {
    const activeW = tabAspect / sAspect;
    const padX = (1 - activeW) / 2;
    rx = clamp01((nx - padX) / activeW);
  }

  return {
    x: Math.round(rx * vp.width),
    y: Math.round(ry * vp.height),
  };
}

function resetSessionRefs(): void {
  attachedTabId = null;
  viewport = null;
  lastViewportAt = 0;
  cursorReadyTabId = null;
  lastCursorAt = 0;
  moveInFlight = false;
  pendingMove = null;
  heldModifiers.clear();
}

function computeModifiersMask(input: KeyInputEvent): number {
  return (
    (input.altKey ? 1 : 0) |
    (input.ctrlKey ? 2 : 0) |
    (input.metaKey ? 4 : 0) |
    (input.shiftKey ? 8 : 0)
  );
}

function isBlockedShortcut(input: KeyInputEvent): boolean {
  const key = input.key.toLowerCase();
  const hasPrimary = Boolean(input.ctrlKey || input.metaKey);

  if (key === "f12") return true;
  if (input.altKey && key === "f4") return true;
  if (hasPrimary && BLOCKED_PRIMARY_KEYS.has(key)) return true;
  if (hasPrimary && input.shiftKey && BLOCKED_DEVTOOLS_KEYS.has(key)) return true;
  return false;
}

function handleDebuggerEvent(
  source: chrome.debugger.Debuggee,
  method: string,
  params?: object,
): void {
  if (method === "Page.frameResized") {
    if (source.tabId !== undefined && source.tabId === attachedTabId) {
      void refreshViewport(source.tabId).catch(() => {});
    }
    return;
  }
  if (method !== "Target.attachedToTarget") return;
  const url = (params as TargetAttachedParams | undefined)?.targetInfo?.url ?? "";
  if (RESTRICTED_PREFIXES.some((prefix) => url.startsWith(prefix))) return;
}

function ensureEventListener(): void {
  if (onEventRegistered) return;
  chrome.debugger.onEvent.addListener(handleDebuggerEvent);
  onEventRegistered = true;
}

async function sendCommand<T = void>(
  tabId: number,
  method: string,
  params?: object,
): Promise<T> {
  return (await chrome.debugger.sendCommand({ tabId }, method, params)) as T;
}

function updateInTabCursor(
  tabId: number,
  x: number,
  y: number,
  pressed?: boolean,
  force = false,
): void {
  const now = Date.now();
  const needsInstall = cursorReadyTabId !== tabId;
  if (!force && !needsInstall && now - lastCursorAt < CURSOR_THROTTLE_MS) return;

  lastCursorAt = now;
  const callExpr = `window.__fleroCur?.(${x},${y},${pressed ? 1 : 0})`;
  const expression = needsInstall ? `${CURSOR_INSTALL_EXPR};${callExpr}` : callExpr;
  cursorReadyTabId = tabId;
  void sendCommand(tabId, "Runtime.evaluate", { expression, silent: true }).catch(() => {});
}

async function installFullscreenShim(tabId: number): Promise<void> {
  await sendCommand(tabId, "Runtime.evaluate", {
    expression: FS_INSTALL_EXPR,
    silent: true,
  });
}

async function removeInTabCursor(tabId: number): Promise<void> {
  cursorReadyTabId = null;
  try {
    await sendCommand(tabId, "Runtime.evaluate", {
      expression: `document.getElementById(${JSON.stringify(CURSOR_ID)})?.remove();delete window.__fleroCur`,
      silent: true,
    });
  } catch {
    // Tab may already be navigating or closed.
  }
}

export function syncDetached(tabId: number): void {
  if (attachedTabId !== tabId) return;
  resetSessionRefs();
}

async function readInnerViewport(tabId: number): Promise<Viewport | null> {
  try {
    const res = await sendCommand<{ result?: { value?: Partial<Viewport> } }>(
      tabId,
      "Runtime.evaluate",
      {
        expression: "({ width: window.innerWidth, height: window.innerHeight })",
        returnByValue: true,
        silent: true,
      },
    );
    const value = res.result?.value;
    if (
      !value ||
      typeof value.width !== "number" ||
      typeof value.height !== "number" ||
      !Number.isFinite(value.width) ||
      !Number.isFinite(value.height) ||
      value.width <= 0 ||
      value.height <= 0
    ) {
      return null;
    }
    return {
      width: Math.max(1, Math.round(value.width)),
      height: Math.max(1, Math.round(value.height)),
    };
  } catch {
    return null;
  }
}

export async function refreshViewport(tabId: number): Promise<Viewport> {
  const inner = await readInnerViewport(tabId);
  if (inner) {
    viewport = inner;
    lastViewportAt = Date.now();
    return inner;
  }
  const metrics = await sendCommand<LayoutMetricsResult>(tabId, "Page.getLayoutMetrics");
  const rect = metrics.cssLayoutViewport ?? metrics.cssVisualViewport;
  const next: Viewport = {
    width: Math.max(1, Math.round(rect?.clientWidth ?? 1)),
    height: Math.max(1, Math.round(rect?.clientHeight ?? 1)),
  };
  viewport = next;
  lastViewportAt = Date.now();
  return next;
}

export async function flushModifiers(tabId: number): Promise<void> {
  if (heldModifiers.size === 0) return;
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

  try {
    await flushModifiers(target);
  } catch {
    // Best effort before detach.
  }

  await removeInTabCursor(target);

  try {
    await chrome.debugger.detach({ tabId: target });
  } catch {
    // Tab may already be closed or detached.
  } finally {
    syncDetached(target);
  }
}

export async function attachTab(tabId: number, nextStreamAspect?: number): Promise<void> {
  if (attachedTabId !== null) await detachTab(attachedTabId);
  if (
    typeof nextStreamAspect === "number" &&
    Number.isFinite(nextStreamAspect) &&
    nextStreamAspect > 0
  ) {
    streamAspect = nextStreamAspect;
  }

  ensureEventListener();
  try {
    await chrome.debugger.attach({ tabId }, CDP_VERSION);
    attachedTabId = tabId;

    try {
      await sendCommand(tabId, "Page.enable");
    } catch {
      // Keep attached even if Page domain cannot be enabled.
    }

    try {
      await sendCommand(tabId, "Target.setAutoAttach", {
        autoAttach: true,
        waitForDebuggerOnStart: false,
        flatten: true,
        filter: [{ type: "iframe", exclude: false }],
      });
    } catch {
      // Ignore single rejected iframe auto-attach; keep main-tab debugger attached.
    }

    try {
      await installFullscreenShim(tabId);
    } catch {
      // Never break attachment if shim injection fails.
    }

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
      await sendCommand(tabId, "Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: next.x,
        y: next.y,
      });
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
    updateInTabCursor(tabId, x, y, false, false);
    if (!moveInFlight) await flushMoveQueue(tabId);
    return;
  }

  pendingMove = null;
  const isClickEdge = input.kind === "down" || input.kind === "up";
  updateInTabCursor(tabId, x, y, input.kind === "down", isClickEdge);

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

const MAX_TEXT_LEN = 200;

async function dispatchKey(tabId: number, input: KeyInputEvent): Promise<void> {
  if (isBlockedShortcut(input)) return;

  if (isModifierKey(input.key)) {
    if (input.kind === "keydown") heldModifiers.add(input.key);
    else heldModifiers.delete(input.key);
  }

  const modifiers = computeModifiersMask(input);
  const base = {
    key: input.key,
    code: input.code,
    windowsVirtualKeyCode: input.keyCode,
    modifiers,
  };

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

  const hasChordModifier = Boolean(input.ctrlKey || input.metaKey || input.altKey);
  if (!hasChordModifier && input.text && input.text.length === 1) {
    await sendCommand(tabId, "Input.dispatchKeyEvent", {
      type: "char",
      text: input.text,
      modifiers,
    });
  }
}

function isKeyEvent(input: RemoteInputEvent): input is KeyInputEvent {
  return input.kind === "keydown" || input.kind === "keyup";
}

export async function dispatchInput(tabId: number, input: RemoteInputEvent): Promise<void> {
  if (attachedTabId !== tabId) return;
  if (input.kind === "text") {
    if (typeof input.text !== "string" || input.text.length === 0) return;
    await sendCommand(tabId, "Input.insertText", { text: input.text.slice(0, MAX_TEXT_LEN) });
    return;
  }
  if (isKeyEvent(input)) {
    await dispatchKey(tabId, input);
    return;
  }
  await dispatchMouse(tabId, input);
}
