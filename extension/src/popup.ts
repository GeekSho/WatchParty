import type { BridgeRequest, BridgeResponse, ExtensionSessionState } from "./types.js";

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const statusBadge = byId<HTMLSpanElement>("status-badge");
const tabTitleEl = byId<HTMLDivElement>("tab-title");
const errorBox = byId<HTMLDivElement>("error-box");
const shareBtn = byId<HTMLButtonElement>("share-btn");
const stopBtn = byId<HTMLButtonElement>("stop-btn");

let currentTab: chrome.tabs.Tab | null = null;

function setError(message: string | null): void {
  errorBox.textContent = message ?? "";
  errorBox.classList.toggle("hidden", !message);
}

function render(state: ExtensionSessionState): void {
  const isBusy = state.active || state.debuggerAttached;
  statusBadge.textContent = isBusy ? "LIVE" : "IDLE";
  statusBadge.classList.toggle("live", isBusy);
  tabTitleEl.textContent = isBusy ? (state.targetTitle ?? `Tab #${state.targetTabId ?? "?"}`) : "No tab shared";
  tabTitleEl.classList.toggle("active", isBusy);
  stopBtn.classList.toggle("hidden", !isBusy);
}

const send = async (req: BridgeRequest): Promise<BridgeResponse> =>
  (await chrome.runtime.sendMessage(req)) as BridgeResponse;

async function refresh(): Promise<void> {
  const [tabs, res] = await Promise.all([
    chrome.tabs.query({ active: true, currentWindow: true }),
    send({ type: "GET_STATE" }),
  ]);
  currentTab = tabs[0] ?? null;
  if (res.ok && res.type === "GET_STATE") render(res.state);
}

function runAction(btn: HTMLButtonElement, fn: () => Promise<void>): void {
  void (async () => {
    setError(null);
    btn.disabled = true;
    try {
      await fn();
    } finally {
      btn.disabled = false;
    }
  })();
}

shareBtn.addEventListener("click", () =>
  runAction(shareBtn, async () => {
    if (!currentTab?.id) {
      setError("No active tab found.");
      return;
    }
    const res = await send({
      type: "START_TAB_CAPTURE",
      targetTabId: currentTab.id,
      targetTitle: currentTab.title ?? null,
    });
    if (!res.ok) setError(res.error);
    else if (res.type === "START_TAB_CAPTURE") render(res.state);
  }),
);

stopBtn.addEventListener("click", () =>
  runAction(stopBtn, async () => {
    const res = await send({ type: "KILL_SWITCH" });
    if (!res.ok) setError(res.error);
    else await refresh();
  }),
);

void refresh();
