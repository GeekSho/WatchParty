import { attachTab, detachTab, dispatchInput, syncDetached } from "./cdp.js";
import type { BridgeRequest, BridgeResponse, ExtensionSessionState } from "./types.js";

const SESSION_KEY = "flero_session";
const FLERO_ORIGINS = [
  "https://flero.vercel.app/*",
  "http://localhost:5173/*",
  "http://127.0.0.1:5173/*",
];
const RESTRICTED_PREFIXES = [
  "chrome://",
  "chrome-extension://",
  "https://chromewebstore.google.com",
];

const IDLE_SESSION: ExtensionSessionState = {
  active: false,
  targetTabId: null,
  targetTitle: null,
  consumerTabId: null,
  debuggerAttached: false,
};

let sessionCache: ExtensionSessionState | null = null;

async function getSession(): Promise<ExtensionSessionState> {
  if (sessionCache) return sessionCache;
  const stored = await chrome.storage.session.get(SESSION_KEY);
  const value = stored[SESSION_KEY] as ExtensionSessionState | undefined;
  sessionCache = value ? { ...IDLE_SESSION, ...value } : { ...IDLE_SESSION };
  return sessionCache;
}

async function setSession(next: ExtensionSessionState): Promise<ExtensionSessionState> {
  sessionCache = next;
  await chrome.storage.session.set({ [SESSION_KEY]: next });
  return next;
}

async function notifyConsumer(
  consumerTabId: number | null,
  event: "TAB_CAPTURE_READY" | "CONTROL_DETACHED" | "SESSION_ENDED",
  payload?: unknown,
): Promise<void> {
  if (consumerTabId === null) return;
  try {
    await chrome.tabs.sendMessage(consumerTabId, { event, payload });
  } catch {
    // Consumer tab may be closed or without an active bridge.
  }
}

function isRestrictedUrl(url: string | undefined): boolean {
  if (!url) return false;
  return RESTRICTED_PREFIXES.some((prefix) => url.startsWith(prefix));
}

async function handleStartCapture(
  targetTabId: number,
  targetTitle: string | null,
): Promise<BridgeResponse> {
  const fleroTabs = await chrome.tabs.query({ url: FLERO_ORIGINS });
  const consumerTab = fleroTabs[0];
  if (!consumerTab?.id) {
    return { ok: false, error: "Open a Flero room tab first." };
  }
  if (targetTabId === consumerTab.id) {
    return { ok: false, error: "Switch to the movie tab before clicking Share." };
  }

  const streamId = await chrome.tabCapture.getMediaStreamId({
    targetTabId,
    consumerTabId: consumerTab.id,
  });

  const prev = await getSession();
  if (prev.targetTabId !== null) await detachTab(prev.targetTabId);

  const state = await setSession({
    active: true,
    targetTabId,
    targetTitle,
    consumerTabId: consumerTab.id,
    debuggerAttached: false,
  });

  await notifyConsumer(consumerTab.id, "TAB_CAPTURE_READY", {
    streamId,
    targetTabId,
    targetTitle,
  });
  return { ok: true, type: "START_TAB_CAPTURE", state };
}

async function handleAttachControl(streamAspect?: number): Promise<BridgeResponse> {
  const session = await getSession();
  if (!session.active || session.targetTabId === null) {
    return { ok: false, error: "No active shared tab." };
  }
  await attachTab(session.targetTabId, streamAspect);
  const state = await setSession({ ...session, debuggerAttached: true });
  return { ok: true, type: "ATTACH_CONTROL", state };
}

async function handleDetachControl(): Promise<BridgeResponse> {
  const session = await getSession();
  await detachTab(session.targetTabId ?? undefined);
  const state = await setSession({ ...session, debuggerAttached: false });
  return { ok: true, type: "DETACH_CONTROL", state };
}

async function handleKillSwitch(): Promise<BridgeResponse> {
  const session = await getSession();
  await detachTab(session.targetTabId ?? undefined);
  await setSession({ ...IDLE_SESSION });
  await notifyConsumer(session.consumerTabId, "SESSION_ENDED");
  return { ok: true, type: "KILL_SWITCH" };
}

async function routeMessage(msg: BridgeRequest): Promise<BridgeResponse> {
  if (msg.type === "PING") {
    return { ok: true, type: "PING", version: chrome.runtime.getManifest().version };
  }
  if (msg.type === "GET_STATE") {
    return { ok: true, type: "GET_STATE", state: await getSession() };
  }
  if (msg.type === "START_TAB_CAPTURE") {
    return handleStartCapture(msg.targetTabId, msg.targetTitle ?? null);
  }
  if (msg.type === "ATTACH_CONTROL") {
    return handleAttachControl(msg.streamAspect);
  }
  if (msg.type === "DETACH_CONTROL") {
    return handleDetachControl();
  }
  if (msg.type === "DISPATCH_INPUT") {
    const session = await getSession();
    if (!session.active || !session.debuggerAttached || session.targetTabId === null) {
      return { ok: false, error: "Remote control is not active." };
    }
    await dispatchInput(session.targetTabId, msg.input);
    return { ok: true, type: "DISPATCH_INPUT" };
  }
  return handleKillSwitch();
}

chrome.debugger.onDetach.addListener((source, reason) => {
  const tabId = source.tabId;
  if (tabId === undefined) return;
  void (async () => {
    const session = await getSession();
    if (session.targetTabId !== tabId) return;
    syncDetached(tabId);
    await setSession({ ...session, debuggerAttached: false });
    await notifyConsumer(session.consumerTabId, "CONTROL_DETACHED", { reason });
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    const session = await getSession();
    if (tabId !== session.targetTabId && tabId !== session.consumerTabId) return;
    await detachTab(session.targetTabId ?? undefined);
    await setSession({ ...IDLE_SESSION });
    if (tabId !== session.consumerTabId) {
      await notifyConsumer(session.consumerTabId, "SESSION_ENDED");
    }
  })();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!isRestrictedUrl(changeInfo.url)) return;
  void (async () => {
    const session = await getSession();
    if (tabId !== session.targetTabId) return;
    await detachTab(tabId);
    await setSession({ ...session, debuggerAttached: false });
    await notifyConsumer(session.consumerTabId, "CONTROL_DETACHED", { reason: "restricted_url" });
  })();
});

chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
  const msg = raw as BridgeRequest | undefined;
  if (!msg || typeof msg.type !== "string") return false;

  void routeMessage(msg)
    .then(sendResponse)
    .catch((err: unknown) => {
      const error = err instanceof Error ? err.message : "Extension request failed.";
      sendResponse({ ok: false, error } satisfies BridgeResponse);
    });
  return true;
});
