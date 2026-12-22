import { attachTab, detachTab, dispatchInput, syncDetached } from "./cdp.js";
import type {
  BridgeRequest,
  BridgeResponse,
  ExtensionSessionState,
  HostContext,
  OffscreenRequest,
  OffscreenResponse,
  StreamFps,
} from "./types.js";

const SESSION_KEY = "flero_session";
const CONTEXT_KEY = "flero_host_context";
const OFFSCREEN_PATH = "offscreen.html";
const FLERO_ORIGINS = ["https://flero.vercel.app/*", "http://localhost:5173/*", "http://127.0.0.1:5173/*"];
const RESTRICTED_PREFIXES = ["chrome://", "chrome-extension://", "https://chromewebstore.google.com"];
const IDLE_SESSION: ExtensionSessionState = {
  active: false,
  targetTabId: null,
  targetTitle: null,
  consumerTabId: null,
  roomId: null,
  debuggerAttached: false,
  fps: 30,
};

let sessionCache: ExtensionSessionState | null = null;
let hostContextCache: HostContext | null | undefined;
let creatingOffscreen: Promise<void> | null = null;
let hostSelfControl = false;

async function getSession(): Promise<ExtensionSessionState> {
  if (!sessionCache) {
    const stored = await chrome.storage.session.get(SESSION_KEY);
    const value = stored[SESSION_KEY] as ExtensionSessionState | undefined;
    sessionCache = value ? { ...IDLE_SESSION, ...value } : { ...IDLE_SESSION };
  }
  return sessionCache;
}

async function setSession(next: ExtensionSessionState): Promise<ExtensionSessionState> {
  sessionCache = next;
  await chrome.storage.session.set({ [SESSION_KEY]: next });
  return next;
}

async function getHostContext(): Promise<HostContext | null> {
  if (hostContextCache === undefined) {
    const stored = await chrome.storage.session.get(CONTEXT_KEY);
    hostContextCache = (stored[CONTEXT_KEY] as HostContext | null | undefined) ?? null;
  }
  return hostContextCache;
}

async function setHostContext(next: HostContext | null): Promise<void> {
  hostContextCache = next;
  if (next) await chrome.storage.session.set({ [CONTEXT_KEY]: next });
  else await chrome.storage.session.remove(CONTEXT_KEY);
}

async function notifyFleroTabs(event: "CONTROL_DETACHED" | "SESSION_ENDED", payload?: unknown): Promise<void> {
  const tabs = await chrome.tabs.query({ url: FLERO_ORIGINS });
  await Promise.all(
    tabs.map((t) => (t.id ? chrome.tabs.sendMessage(t.id, { event, payload }).catch(() => {}) : undefined)),
  );
}

const sendToOffscreen = async (msg: OffscreenRequest): Promise<OffscreenResponse> =>
  (await chrome.runtime.sendMessage(msg)) as OffscreenResponse;

async function ensureOffscreenDocument(): Promise<void> {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });
  if (contexts.length > 0) return;
  creatingOffscreen ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      reasons: [
        chrome.offscreen.Reason.USER_MEDIA,
        chrome.offscreen.Reason.WEB_RTC,
        chrome.offscreen.Reason.AUDIO_PLAYBACK,
      ],
      justification: "Persistent tab capture WebRTC broadcast and local audio playback.",
    })
    .finally(() => {
      creatingOffscreen = null;
    });
  await creatingOffscreen;
}

async function handleStartCapture(targetTabId: number, targetTitle: string | null): Promise<BridgeResponse> {
  const ctx = await getHostContext();
  if (!ctx?.roomId || !ctx.serverUrl || !ctx.accessToken) {
    return { ok: false, error: "Open a Flero room tab first." };
  }
  const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId });
  const prev = await getSession();
  if (prev.targetTabId !== null) await detachTab(prev.targetTabId);
  hostSelfControl = false;
  await ensureOffscreenDocument();
  const res = await sendToOffscreen({ target: "offscreen", type: "OFFSCREEN_START", streamId, ...ctx });
  if (!res?.ok) return { ok: false, error: res?.error ?? "Failed to start offscreen broadcast." };
  const state = await setSession({ ...IDLE_SESSION, active: true, targetTabId, targetTitle, roomId: ctx.roomId });
  return { ok: true, type: "START_TAB_CAPTURE", state };
}

async function handleSetStreamFps(fps: StreamFps): Promise<BridgeResponse> {
  const session = await getSession();
  if (!session.active) return { ok: false, error: "No active shared tab." };
  const res = await sendToOffscreen({ target: "offscreen", type: "OFFSCREEN_SET_FPS", fps });
  if (!res?.ok) return { ok: false, error: res?.error ?? "Failed to update stream FPS." };
  return { ok: true, type: "SET_STREAM_FPS", state: await setSession({ ...session, fps }) };
}

async function endSession(stopOffscreen: boolean): Promise<void> {
  const session = await getSession();
  hostSelfControl = false;
  if (stopOffscreen) await sendToOffscreen({ target: "offscreen", type: "OFFSCREEN_STOP" }).catch(() => {});
  await detachTab(session.targetTabId ?? undefined);
  await chrome.offscreen.closeDocument().catch(() => {});
  await setSession({ ...IDLE_SESSION });
  await notifyFleroTabs("SESSION_ENDED");
}

async function handleControlState(controllerSocketId: string | null, streamAspect?: number): Promise<BridgeResponse> {
  const session = await getSession();
  if (!session.active || session.targetTabId === null) return { ok: true, type: "OFFSCREEN_CONTROL_STATE" };
  if (controllerSocketId !== null && !session.debuggerAttached) {
    await attachTab(session.targetTabId, streamAspect);
    await setSession({ ...session, debuggerAttached: true });
  } else if (controllerSocketId === null && !hostSelfControl && session.debuggerAttached) {
    await detachTab(session.targetTabId);
    await setSession({ ...session, debuggerAttached: false });
  }
  return { ok: true, type: "OFFSCREEN_CONTROL_STATE" };
}

async function routeMessage(msg: BridgeRequest): Promise<BridgeResponse> {
  switch (msg.type) {
    case "PING":
      return { ok: true, type: "PING", version: chrome.runtime.getManifest().version };
    case "GET_STATE":
      return { ok: true, type: "GET_STATE", state: await getSession() };
    case "SYNC_HOST_CONTEXT": {
      await setHostContext(msg.context);
      const session = await getSession();
      if (session.active && msg.context?.accessToken && session.roomId === msg.context.roomId) {
        void sendToOffscreen({
          target: "offscreen",
          type: "OFFSCREEN_UPDATE_TOKEN",
          accessToken: msg.context.accessToken,
        }).catch(() => {});
      }
      return { ok: true, type: "SYNC_HOST_CONTEXT" };
    }
    case "START_TAB_CAPTURE":
      return handleStartCapture(msg.targetTabId, msg.targetTitle ?? null);
    case "SET_STREAM_FPS":
      return handleSetStreamFps(msg.fps);
    case "ATTACH_CONTROL": {
      const session = await getSession();
      if (!session.active || session.targetTabId === null) return { ok: false, error: "No active shared tab." };
      await attachTab(session.targetTabId, msg.streamAspect);
      hostSelfControl = true;
      return { ok: true, type: "ATTACH_CONTROL", state: await setSession({ ...session, debuggerAttached: true }) };
    }
    case "DETACH_CONTROL": {
      const session = await getSession();
      hostSelfControl = false;
      await detachTab(session.targetTabId ?? undefined);
      return { ok: true, type: "DETACH_CONTROL", state: await setSession({ ...session, debuggerAttached: false }) };
    }
    case "DISPATCH_INPUT":
    case "OFFSCREEN_INPUT": {
      const session = await getSession();
      if (!session.active || !session.debuggerAttached || session.targetTabId === null) {
        return msg.type === "OFFSCREEN_INPUT"
          ? { ok: true, type: "OFFSCREEN_INPUT" }
          : { ok: false, error: "Remote control is not active." };
      }
      await dispatchInput(session.targetTabId, msg.input);
      return { ok: true, type: msg.type };
    }
    case "OFFSCREEN_CONTROL_STATE":
      return handleControlState(msg.controllerSocketId, msg.streamAspect);
    case "OFFSCREEN_ENDED":
      await endSession(false);
      return { ok: true, type: "OFFSCREEN_ENDED" };
    default:
      await endSession(true);
      return { ok: true, type: msg.type === "STOP_SESSION" ? "STOP_SESSION" : "KILL_SWITCH" };
  }
}

async function detachWithNotice(tabId: number, reason: string, useSyncOnly: boolean): Promise<void> {
  const session = await getSession();
  if (session.targetTabId !== tabId) return;
  hostSelfControl = false;
  if (useSyncOnly) syncDetached(tabId);
  else await detachTab(tabId);
  await setSession({ ...session, debuggerAttached: false });
  await notifyFleroTabs("CONTROL_DETACHED", { reason });
}

chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId !== undefined) void detachWithNotice(source.tabId, reason, true);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void getSession().then((s) => (tabId === s.targetTabId ? endSession(true) : undefined));
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url && RESTRICTED_PREFIXES.some((p) => changeInfo.url!.startsWith(p))) {
    void detachWithNotice(tabId, "restricted_url", false);
  }
});

chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
  const msg = raw as (BridgeRequest & { target?: string }) | undefined;
  if (!msg || msg.target === "offscreen" || typeof msg.type !== "string") return false;
  void routeMessage(msg)
    .then(sendResponse)
    .catch((err: unknown) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : "Extension request failed.",
      } satisfies BridgeResponse);
    });
  return true;
});
