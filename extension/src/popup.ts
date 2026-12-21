import type { BridgeRequest, BridgeResponse, ExtensionSessionState } from "./types.js";

const statusBadge = document.getElementById("status-badge") as HTMLSpanElement;
const tabTitleEl = document.getElementById("tab-title") as HTMLDivElement;
const errorBox = document.getElementById("error-box") as HTMLDivElement;
const shareBtn = document.getElementById("share-btn") as HTMLButtonElement;
const stopBtn = document.getElementById("stop-btn") as HTMLButtonElement;

let currentTab: chrome.tabs.Tab | null = null;

function setError(message: string | null): void {
  if (!message) {
    errorBox.textContent = "";
    errorBox.classList.add("hidden");
    return;
  }
  errorBox.textContent = message;
  errorBox.classList.remove("hidden");
}

function getStatusLabel(state: ExtensionSessionState): string {
  if (state.debuggerAttached) return "Remote Control Active";
  if (state.active) return "Streaming Tab";
  return "Idle";
}

function render(state: ExtensionSessionState): void {
  const isBusy = state.active || state.debuggerAttached;
  statusBadge.textContent = getStatusLabel(state);
  statusBadge.classList.toggle("live", isBusy);
  tabTitleEl.textContent = isBusy ? (state.targetTitle ?? `Tab #${state.targetTabId ?? "?"}`) : "No tab shared";
  stopBtn.classList.toggle("hidden", !isBusy);
}

async function send(req: BridgeRequest): Promise<BridgeResponse> {
  return (await chrome.runtime.sendMessage(req)) as BridgeResponse;
}

async function refresh(): Promise<void> {
  const [tabs, res] = await Promise.all([
    chrome.tabs.query({ active: true, currentWindow: true }),
    send({ type: "GET_STATE" }),
  ]);
  currentTab = tabs[0] ?? null;
  if (res.ok && res.type === "GET_STATE") render(res.state);
}

shareBtn.addEventListener("click", () => {
  void (async () => {
    setError(null);
    if (!currentTab?.id) {
      setError("No active tab found.");
      return;
    }
    shareBtn.disabled = true;
    try {
      const res = await send({
        type: "START_TAB_CAPTURE",
        targetTabId: currentTab.id,
        targetTitle: currentTab.title ?? null,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (res.type === "START_TAB_CAPTURE") render(res.state);
    } finally {
      shareBtn.disabled = false;
    }
  })();
});

stopBtn.addEventListener("click", () => {
  void (async () => {
    setError(null);
    stopBtn.disabled = true;
    try {
      const res = await send({ type: "KILL_SWITCH" });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      await refresh();
    } finally {
      stopBtn.disabled = false;
    }
  })();
});

void refresh();
