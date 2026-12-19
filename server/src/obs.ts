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

function waitForStreamStopped(timeoutMs = 5000): Promise<void> {
  return new Promise((resolve) => {
    const onState = (data: { outputState: string }) => {
      if (data.outputState !== "OBS_WEBSOCKET_OUTPUT_STOPPED") return;
      cleanup();
      resolve();
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      obs.off("StreamStateChanged", onState);
    };
    obs.on("StreamStateChanged", onState);
  });
}

export async function setFps(fps: 30 | 60): Promise<30 | 60> {
  if (!connected) throw new Error("OBS is not connected");

  const { outputActive } = await obs.call("GetStreamStatus");
  if (outputActive) {
    const stopped = waitForStreamStopped();
    await obs.call("StopStream");
    await stopped;
  }

  await obs.call("SetVideoSettings", { fpsNumerator: fps, fpsDenominator: 1 });

  if (outputActive) {
    await obs.call("StartStream");
  }

  return fps;
}
