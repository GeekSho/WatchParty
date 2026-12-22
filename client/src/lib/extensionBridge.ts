export type MouseButton = "left" | "middle" | "right";

export type MouseInputEvent =
  | { kind: "move"; nx: number; ny: number }
  | {
      kind: "down" | "up";
      nx: number;
      ny: number;
      button: MouseButton;
      clickCount?: 1 | 2;
    }
  | {
      kind: "wheel";
      nx: number;
      ny: number;
      deltaX: number;
      deltaY: number;
    };

export interface KeyInputEvent {
  kind: "keydown" | "keyup";
  key: string;
  code: string;
  keyCode: number;
  text?: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

export interface TextInputEvent {
  kind: "text";
  text: string;
}

export type RemoteInputEvent = MouseInputEvent | KeyInputEvent | TextInputEvent;

export interface HostContext {
  roomId: string;
  serverUrl: string;
  accessToken: string;
}

export interface ExtensionSessionState {
  active: boolean;
  targetTabId: number | null;
  targetTitle: string | null;
  consumerTabId: number | null;
  roomId: string | null;
  debuggerAttached: boolean;
  fps: 30 | 60;
}

export type BridgeRequest =
  | { type: "PING" }
  | { type: "SYNC_HOST_CONTEXT"; context: HostContext | null }
  | { type: "START_TAB_CAPTURE"; targetTabId: number; targetTitle?: string | null }
  | { type: "SET_STREAM_FPS"; fps: 30 | 60 }
  | { type: "ATTACH_CONTROL"; targetTabId?: number; streamAspect?: number }
  | { type: "DETACH_CONTROL" }
  | { type: "DISPATCH_INPUT"; input: RemoteInputEvent }
  | { type: "GET_STATE" }
  | { type: "STOP_SESSION" }
  | { type: "KILL_SWITCH" };

export type BridgeResponse =
  | { ok: true; type: "PING"; version: string }
  | {
      ok: true;
      type: "START_TAB_CAPTURE" | "ATTACH_CONTROL" | "DETACH_CONTROL" | "GET_STATE" | "SET_STREAM_FPS";
      state: ExtensionSessionState;
    }
  | { ok: true; type: "SYNC_HOST_CONTEXT" | "DISPATCH_INPUT" | "STOP_SESSION" | "KILL_SWITCH" }
  | { ok: false; error: string };

export type ExtensionEventName = "TAB_CAPTURE_READY" | "CONTROL_DETACHED" | "SESSION_ENDED";
export type ExtensionEventHandler = (event: string, payload: unknown) => void;

interface IncomingMessage {
  channel?: unknown;
  id?: unknown;
  response?: unknown;
  event?: unknown;
  payload?: unknown;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  timer: number;
}

const REQ_CHANNEL = "flero-ext-req";
const pending = new Map<string, PendingRequest>();
const subscribers = new Set<ExtensionEventHandler>();
let listenerInitialized = false;

function handleWindowMessage(event: MessageEvent<unknown>): void {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const data = event.data as IncomingMessage | null;
  if (!data || typeof data.channel !== "string") return;

  if (data.channel === "flero-ext-res" && typeof data.id === "string") {
    const entry = pending.get(data.id);
    if (!entry) return;
    window.clearTimeout(entry.timer);
    pending.delete(data.id);
    entry.resolve(data.response);
    return;
  }

  if (data.channel === "flero-ext-event" && typeof data.event === "string") {
    for (const handler of subscribers) handler(data.event, data.payload);
  }
}

function ensureListener(): void {
  if (listenerInitialized || typeof window === "undefined") return;
  window.addEventListener("message", handleWindowMessage);
  listenerInitialized = true;
}

export function sendExtensionRequest<T = BridgeResponse>(
  payload: BridgeRequest,
  timeoutMs = 2000,
): Promise<T> {
  ensureListener();
  const id = crypto.randomUUID();
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Extension request timed out: ${payload.type}`));
    }, timeoutMs);
    pending.set(id, { resolve: resolve as (value: unknown) => void, timer });
    window.postMessage({ channel: REQ_CHANNEL, id, payload }, window.location.origin);
  });
}

export async function pingExtension(): Promise<{ installed: boolean; version?: string }> {
  try {
    const res = await sendExtensionRequest({ type: "PING" }, 450);
    if (res.ok && res.type === "PING") {
      return { installed: true, version: res.version };
    }
    return { installed: false };
  } catch {
    return { installed: false };
  }
}

export async function getExtensionState(): Promise<ExtensionSessionState | null> {
  try {
    const res = await sendExtensionRequest({ type: "GET_STATE" });
    return res.ok && res.type === "GET_STATE" ? res.state : null;
  } catch {
    return null;
  }
}

export async function attachExtensionControl(
  streamAspect?: number,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const payload: BridgeRequest =
      typeof streamAspect === "number" && Number.isFinite(streamAspect) && streamAspect > 0
        ? { type: "ATTACH_CONTROL", streamAspect }
        : { type: "ATTACH_CONTROL" };
    const res = await sendExtensionRequest(payload);
    if (res.ok && res.type === "ATTACH_CONTROL" && res.state.debuggerAttached) {
      return { ok: true };
    }
    return { ok: false, error: res.ok ? "Debugger failed to attach." : res.error };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not attach debugger.",
    };
  }
}

export async function detachExtensionControl(): Promise<void> {
  try {
    await sendExtensionRequest({ type: "DETACH_CONTROL" });
  } catch {
    // Ignore detach failures when extension is unavailable
  }
}

export function dispatchExtensionInput(input: RemoteInputEvent): void {
  if (typeof window === "undefined") return;
  ensureListener();
  window.postMessage(
    { channel: REQ_CHANNEL, id: crypto.randomUUID(), payload: { type: "DISPATCH_INPUT", input } },
    window.location.origin,
  );
}

export async function syncExtensionHostContext(context: HostContext | null): Promise<boolean> {
  try {
    const res = await sendExtensionRequest({ type: "SYNC_HOST_CONTEXT", context });
    return res.ok;
  } catch {
    return false;
  }
}

export async function setExtensionStreamFps(fps: 30 | 60): Promise<boolean> {
  try {
    const res = await sendExtensionRequest({ type: "SET_STREAM_FPS", fps });
    return res.ok;
  } catch {
    return false;
  }
}

export async function stopExtensionSession(): Promise<boolean> {
  try {
    const res = await sendExtensionRequest({ type: "STOP_SESSION" });
    return res.ok;
  } catch {
    return false;
  }
}

export async function killExtensionSession(): Promise<void> {
  try {
    await sendExtensionRequest({ type: "KILL_SWITCH" });
  } catch {
    // Ignore kill-switch failures when extension is unavailable
  }
}

export function onExtensionEvent(handler: ExtensionEventHandler): () => void {
  ensureListener();
  subscribers.add(handler);
  return () => {
    subscribers.delete(handler);
  };
}
