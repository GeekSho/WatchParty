import { OBSWebSocket } from "obs-websocket-js";

export const obs = new OBSWebSocket();

let connected = false;

obs.on("ConnectionClosed", () => {
  connected = false;
  console.log("[obs] connection closed");
});

export function isObsConnected(): boolean {
  return connected;
}

export async function connectObs(): Promise<void> {
  const url = process.env.OBS_WS_URL || "ws://127.0.0.1:4455";
  const password = process.env.OBS_WS_PASSWORD || "";

  try {
    await obs.connect(url, password);
    connected = true;
    console.log(`[obs] connected to ${url}`);
  } catch (err) {
    connected = false;
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[obs] failed to connect to ${url}: ${message}`);
  }
}
