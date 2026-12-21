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
  event: "TAB_CAPTURE_READY" | "CONTROL_DETACHED" | "SESSION_ENDED";
  payload?: unknown;
}

const ORIGIN = window.location.origin;

function onWindowMessage(event: MessageEvent<unknown>): void {
  if (event.source !== window || event.origin !== ORIGIN) return;
  const data = event.data as Partial<PageRequestMessage> | null;
  if (!data || data.channel !== "flero-ext-req" || typeof data.id !== "string") return;

  const { id, payload } = data;
  if (!chrome.runtime?.id) {
    window.removeEventListener("message", onWindowMessage);
    window.postMessage(
      {
        channel: "flero-ext-res",
        id,
        response: {
          ok: false,
          error: "Extension reloaded. Refresh this Flero tab.",
        } satisfies BridgeErrorResponse,
      },
      ORIGIN,
    );
    return;
  }

  try {
    chrome.runtime.sendMessage(payload, (response: unknown) => {
      if (!chrome.runtime?.id) return;
      const err = chrome.runtime.lastError?.message;
      const result: unknown = err
        ? ({ ok: false, error: err } satisfies BridgeErrorResponse)
        : (response ?? ({ ok: false, error: "No response from extension." } satisfies BridgeErrorResponse));
      window.postMessage({ channel: "flero-ext-res", id, response: result }, ORIGIN);
    });
  } catch {
    const result: BridgeErrorResponse = {
      ok: false,
      error: "Extension reloaded. Refresh this Flero tab.",
    };
    window.postMessage({ channel: "flero-ext-res", id, response: result }, ORIGIN);
  }
}

window.addEventListener("message", onWindowMessage);

chrome.runtime.onMessage.addListener((raw: unknown) => {
  const msg = raw as Partial<BackgroundEventMessage> | null;
  if (!msg || typeof msg.event !== "string") return;
  window.postMessage(
    { channel: "flero-ext-event", event: msg.event, payload: msg.payload },
    ORIGIN,
  );
});
