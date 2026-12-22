interface BridgeErrorResponse {
  ok: false;
  error: string;
}

interface PageRequestMessage {
  channel: "flero-ext-req";
  id: string;
  payload: unknown;
}

interface BackgroundEventMessage {
  event: "CONTROL_DETACHED" | "SESSION_ENDED";
  payload?: unknown;
}

const ORIGIN = window.location.origin;
const RELOADED_ERROR: BridgeErrorResponse = {
  ok: false,
  error: "Extension reloaded. Refresh this Flero tab.",
};

const postRes = (id: string, response: unknown): void =>
  window.postMessage({ channel: "flero-ext-res", id, response }, ORIGIN);

function onWindowMessage(event: MessageEvent<unknown>): void {
  if (event.source !== window || event.origin !== ORIGIN) return;
  const data = event.data as Partial<PageRequestMessage> | null;
  if (!data || data.channel !== "flero-ext-req" || typeof data.id !== "string") return;

  const { id, payload } = data;
  if (!chrome.runtime?.id) {
    window.removeEventListener("message", onWindowMessage);
    postRes(id, RELOADED_ERROR);
    return;
  }

  try {
    chrome.runtime.sendMessage(payload, (response: unknown) => {
      if (!chrome.runtime?.id) return;
      const err = chrome.runtime.lastError?.message;
      const fallback: BridgeErrorResponse = { ok: false, error: err ?? "No response from extension." };
      postRes(id, err ? fallback : (response ?? fallback));
    });
  } catch {
    postRes(id, RELOADED_ERROR);
  }
}

window.addEventListener("message", onWindowMessage);

chrome.runtime.onMessage.addListener((raw: unknown) => {
  const msg = raw as Partial<BackgroundEventMessage> | null;
  if (msg && typeof msg.event === "string") {
    window.postMessage({ channel: "flero-ext-event", event: msg.event, payload: msg.payload }, ORIGIN);
  }
});
