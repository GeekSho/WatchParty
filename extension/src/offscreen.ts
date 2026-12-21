import { io, type Socket } from "socket.io-client";
import type {
  OffscreenRequest,
  OffscreenResponse,
  RemoteInputEvent,
  StreamFps,
} from "./types.js";

const IDLE_TIMEOUT_MS = 300_000;
const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
];
let activeIceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;

async function fetchIceServers(serverUrl: string, accessToken: string): Promise<RTCIceServer[]> {
  try {
    const res = await fetch(`${serverUrl.replace(/\/+$/, "")}/api/ice-servers`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return DEFAULT_ICE_SERVERS;
    const data = (await res.json()) as { iceServers?: RTCIceServer[] };
    return Array.isArray(data.iceServers) && data.iceServers.length > 0
      ? data.iceServers
      : DEFAULT_ICE_SERVERS;
  } catch {
    return DEFAULT_ICE_SERVERS;
  }
}

interface ControlStatePayload {
  controllerSocketId?: string | null;
}

interface StreamStatePayload {
  isLive?: boolean;
}

let stream: MediaStream | null = null;
let audioCtx: AudioContext | null = null;
let socket: Socket | null = null;
let activeRoomId: string | null = null;
let activeAuthToken = "";
let hasStreamToken = false;
let currentFps: StreamFps = 30;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let streamLive = false;
const peers = new Map<string, RTCPeerConnection>();
const pendingIce = new Map<string, RTCIceCandidateInit[]>();

function getVideoTrack(): MediaStreamTrack | null {
  return stream?.getVideoTracks()[0] ?? null;
}

function getStreamAspect(): number | undefined {
  const settings = getVideoTrack()?.getSettings();
  if (!settings?.width || !settings.height) return undefined;
  return settings.width / settings.height;
}

function clearIdleTimer(): void {
  if (!idleTimer) return;
  clearTimeout(idleTimer);
  idleTimer = null;
}

function syncIdleTimer(): void {
  if (peers.size > 0) {
    clearIdleTimer();
    return;
  }
  if (!stream || idleTimer) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (peers.size > 0) return;
    endAndNotify("idle_timeout");
  }, IDLE_TIMEOUT_MS);
}

function closePeer(viewerSocketId: string): void {
  pendingIce.delete(viewerSocketId);
  const pc = peers.get(viewerSocketId);
  if (!pc) return;
  peers.delete(viewerSocketId);
  pc.onicecandidate = null;
  pc.onconnectionstatechange = null;
  pc.close();
  syncIdleTimer();
}

function queuePendingIce(viewerSocketId: string, candidate: RTCIceCandidateInit): void {
  const queue = pendingIce.get(viewerSocketId);
  if (queue) {
    queue.push(candidate);
    return;
  }
  pendingIce.set(viewerSocketId, [candidate]);
}

async function flushPendingIce(viewerSocketId: string, pc: RTCPeerConnection): Promise<void> {
  const queue = pendingIce.get(viewerSocketId);
  if (!queue?.length) return;
  pendingIce.delete(viewerSocketId);
  for (const candidate of queue) {
    if (peers.get(viewerSocketId) !== pc) return;
    await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
  }
}

function notifyBackground(msg: Record<string, unknown>): void {
  void chrome.runtime.sendMessage(msg).catch(() => {});
}

function teardown(emitStop: boolean, reason: string): void {
  console.warn("[offscreen] teardown reason:", reason);
  clearIdleTimer();
  const roomId = activeRoomId;
  activeRoomId = null;
  activeAuthToken = "";
  hasStreamToken = false;
  streamLive = false;

  if (emitStop && socket?.connected && roomId) {
    socket.emit("webrtc:stop-stream", { roomId });
  }

  for (const id of Array.from(peers.keys())) {
    closePeer(id);
  }
  pendingIce.clear();
  clearIdleTimer();

  const currentStream = stream;
  stream = null;
  if (currentStream) {
    for (const track of currentStream.getTracks()) {
      track.onended = null;
      track.stop();
    }
  }

  const currentCtx = audioCtx;
  audioCtx = null;
  if (currentCtx) {
    void currentCtx.close().catch(() => {});
  }

  const currentSocket = socket;
  socket = null;
  if (currentSocket) {
    currentSocket.removeAllListeners();
    currentSocket.disconnect();
  }
  activeIceServers = DEFAULT_ICE_SERVERS;
}

function endAndNotify(reason: string): void {
  if (!stream && !socket && !activeRoomId) return;
  teardown(true, reason);
  notifyBackground({ type: "OFFSCREEN_ENDED", reason });
}

async function applySenderParams(pc: RTCPeerConnection, fps: StreamFps): Promise<void> {
  const sender = pc.getSenders().find((s) => s.track?.kind === "video");
  if (!sender) return;
  const params = sender.getParameters();
  params.degradationPreference = "maintain-resolution";
  const encodings = params.encodings?.length ? params.encodings : [{}];
  params.encodings = encodings.map((enc) => ({
    ...enc,
    maxFramerate: fps,
    maxBitrate: fps === 60 ? 8_000_000 : 5_000_000,
    scaleResolutionDownBy: 1,
  }));
  await sender.setParameters(params).catch(() => {});
}

async function createPeerOffer(viewerSocketId: string): Promise<void> {
  if (!stream || !socket) return;
  closePeer(viewerSocketId);

  const pc = new RTCPeerConnection({ iceServers: activeIceServers });
  peers.set(viewerSocketId, pc);
  syncIdleTimer();

  for (const track of stream.getTracks()) {
    pc.addTrack(track, stream);
  }
  await applySenderParams(pc, currentFps);

  pc.onicecandidate = (event) => {
    if (!event.candidate || !socket?.connected) return;
    socket.emit("webrtc:ice-candidate", {
      targetSocketId: viewerSocketId,
      candidate: event.candidate.toJSON(),
    });
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "closed") {
      closePeer(viewerSocketId);
      return;
    }
    if (pc.connectionState === "failed" && socket?.connected) {
      void restartPeerIce(viewerSocketId, pc).catch(() => {});
    }
  };

  const offer = await pc.createOffer();
  if (peers.get(viewerSocketId) !== pc) return;
  await pc.setLocalDescription(offer);
  socket.emit("webrtc:offer", { targetSocketId: viewerSocketId, sdp: pc.localDescription });
}

async function restartPeerIce(viewerSocketId: string, pc: RTCPeerConnection): Promise<void> {
  if (!socket?.connected || peers.get(viewerSocketId) !== pc) return;
  pc.restartIce();
  const offer = await pc.createOffer({ iceRestart: true });
  if (!socket?.connected || peers.get(viewerSocketId) !== pc) return;
  await pc.setLocalDescription(offer);
  socket.emit("webrtc:offer", { targetSocketId: viewerSocketId, sdp: pc.localDescription });
}

function attachSocketListeners(sock: Socket, roomId: string): void {
  sock.on("connect", () => {
    if (!activeRoomId || !stream) return;
    sock.emit("room:join", { roomId });
    sock.emit("webrtc:start-stream", { roomId });
    sock.emit("control:host-ready", { roomId, ready: true });
    for (const [viewerSocketId, pc] of peers.entries()) {
      if (pc.iceConnectionState === "disconnected" || pc.iceConnectionState === "failed") {
        void restartPeerIce(viewerSocketId, pc).catch(() => {});
      }
    }
  });

  sock.on("webrtc:stream-state", (payload?: StreamStatePayload) => {
    if (payload?.isLive) {
      streamLive = true;
      return;
    }
    if (streamLive) endAndNotify("stream_state_idle");
  });

  sock.on("webrtc:stream-token", (payload?: { roomId?: string; streamToken?: string }) => {
    if (
      payload?.roomId === activeRoomId &&
      typeof payload.streamToken === "string" &&
      payload.streamToken.length > 0
    ) {
      activeAuthToken = payload.streamToken;
      hasStreamToken = true;
    }
  });

  sock.on("webrtc:viewer-ready", (payload?: { viewerSocketId?: string }) => {
    if (!payload?.viewerSocketId) return;
    void createPeerOffer(payload.viewerSocketId).catch(() => {
      closePeer(payload.viewerSocketId as string);
    });
  });

  sock.on(
    "webrtc:answer",
    (payload?: { fromSocketId?: string; sdp?: RTCSessionDescriptionInit }) => {
      const fromId = payload?.fromSocketId;
      if (!fromId || !payload.sdp) return;
      const pc = peers.get(fromId);
      if (!pc) return;
      void pc
        .setRemoteDescription(new RTCSessionDescription(payload.sdp))
        .then(() => flushPendingIce(fromId, pc))
        .catch(() => {});
    },
  );

  sock.on(
    "webrtc:ice-candidate",
    (payload?: { fromSocketId?: string; candidate?: RTCIceCandidateInit }) => {
      const fromId = payload?.fromSocketId;
      const candidate = payload?.candidate;
      if (!fromId || !candidate) return;
      const pc = peers.get(fromId);
      if (pc?.remoteDescription) {
        void pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
        return;
      }
      queuePendingIce(fromId, candidate);
    },
  );

  sock.on("webrtc:viewer-left", (payload?: { viewerSocketId?: string }) => {
    if (!payload?.viewerSocketId) return;
    closePeer(payload.viewerSocketId);
  });

  sock.on("webrtc:stream-rejected", () => {
    endAndNotify("stream_rejected");
  });

  sock.on("webrtc:stop-stream", (payload?: { roomId?: string }) => {
    if (!activeRoomId || payload?.roomId !== activeRoomId) return;
    endAndNotify("stop_stream_event");
  });

  sock.on("control:input", (payload?: { input?: RemoteInputEvent }) => {
    if (!payload?.input) return;
    notifyBackground({ type: "OFFSCREEN_INPUT", input: payload.input });
  });

  sock.on("control:state", (payload?: ControlStatePayload) => {
    notifyBackground({
      type: "OFFSCREEN_CONTROL_STATE",
      controllerSocketId: payload?.controllerSocketId ?? null,
      streamAspect: getStreamAspect(),
    });
  });
}

async function handleStart(
  msg: Extract<OffscreenRequest, { type: "OFFSCREEN_START" }>,
): Promise<OffscreenResponse> {
  teardown(true, "restart");
  currentFps = 30;
  activeRoomId = msg.roomId;
  activeAuthToken = msg.accessToken;
  hasStreamToken = false;

  const constraints = {
    audio: {
      mandatory: {
        chromeMediaSource: "tab",
        chromeMediaSourceId: msg.streamId,
      },
    },
    video: {
      mandatory: {
        chromeMediaSource: "tab",
        chromeMediaSourceId: msg.streamId,
        maxWidth: 1920,
        maxHeight: 1080,
        maxFrameRate: 60,
      },
    },
  } as unknown as MediaStreamConstraints;

  try {
    const [capturedStream, iceServers] = await Promise.all([
      navigator.mediaDevices.getUserMedia(constraints),
      fetchIceServers(msg.serverUrl, msg.accessToken),
    ]);
    stream = capturedStream;
    activeIceServers = iceServers;
  } catch (err) {
    teardown(false, "capture_error");
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to capture tab media.",
    };
  }

  const videoTrack = getVideoTrack();
  if (videoTrack) {
    videoTrack.contentHint = "motion";
    void videoTrack.applyConstraints({ frameRate: { ideal: 30, max: 30 } }).catch(() => {});
    videoTrack.onended = () => endAndNotify("track_ended");
  }

  if (stream.getAudioTracks().length > 0) {
    const ctx = new AudioContext();
    ctx.createMediaStreamSource(stream).connect(ctx.destination);
    audioCtx = ctx;
  }

  socket = io(msg.serverUrl, {
    auth: (cb) => cb({ token: activeAuthToken }),
    transports: ["websocket"],
  });
  attachSocketListeners(socket, msg.roomId);
  syncIdleTimer();
  return { ok: true };
}

async function handleSetFps(fps: StreamFps): Promise<OffscreenResponse> {
  currentFps = fps;
  const videoTrack = getVideoTrack();
  if (videoTrack) {
    await videoTrack.applyConstraints({ frameRate: { ideal: fps, max: fps } }).catch(() => {});
  }
  await Promise.all(Array.from(peers.values()).map((pc) => applySenderParams(pc, fps)));
  return { ok: true };
}

type ExtendedOffscreenRequest =
  | OffscreenRequest
  | { target: "offscreen"; type: "OFFSCREEN_UPDATE_TOKEN"; accessToken?: string };

async function routeMessage(msg: ExtendedOffscreenRequest): Promise<OffscreenResponse> {
  if (msg.type === "OFFSCREEN_START") return handleStart(msg);
  if (msg.type === "OFFSCREEN_SET_FPS") return handleSetFps(msg.fps);
  if (msg.type === "OFFSCREEN_UPDATE_TOKEN") {
    if (!hasStreamToken && typeof msg.accessToken === "string" && msg.accessToken.length > 0) {
      activeAuthToken = msg.accessToken;
    }
    return { ok: true };
  }
  teardown(true, "manual_stop");
  return { ok: true };
}

chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
  const msg = raw as ExtendedOffscreenRequest | undefined;
  if (!msg || msg.target !== "offscreen" || typeof msg.type !== "string") return false;

  void routeMessage(msg)
    .then(sendResponse)
    .catch((err: unknown) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : "Offscreen request failed.",
      } satisfies OffscreenResponse);
    });
  return true;
});
