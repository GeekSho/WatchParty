import { io, type Socket } from "socket.io-client";
import type { OffscreenRequest, OffscreenResponse, RemoteInputEvent, StreamFps } from "./types.js";

const IDLE_TIMEOUT_MS = 300_000;
const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
];

let activeIceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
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

const getVideoTrack = (): MediaStreamTrack | null => stream?.getVideoTracks()[0] ?? null;

function getStreamAspect(): number | undefined {
  const s = getVideoTrack()?.getSettings();
  return s?.width && s.height ? s.width / s.height : undefined;
}

const notifyBackground = (msg: Record<string, unknown>): void => {
  void chrome.runtime.sendMessage(msg).catch(() => {});
};

async function fetchIceServers(serverUrl: string, accessToken: string): Promise<RTCIceServer[]> {
  try {
    const res = await fetch(`${serverUrl.replace(/\/+$/, "")}/api/ice-servers`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return DEFAULT_ICE_SERVERS;
    const data = (await res.json()) as { iceServers?: RTCIceServer[] };
    return Array.isArray(data.iceServers) && data.iceServers.length > 0 ? data.iceServers : DEFAULT_ICE_SERVERS;
  } catch {
    return DEFAULT_ICE_SERVERS;
  }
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
    if (peers.size === 0) endAndNotify("idle_timeout");
  }, IDLE_TIMEOUT_MS);
}

function closePeer(id: string): void {
  pendingIce.delete(id);
  const pc = peers.get(id);
  if (!pc) return;
  peers.delete(id);
  pc.onicecandidate = null;
  pc.onconnectionstatechange = null;
  pc.close();
  syncIdleTimer();
}

async function flushPendingIce(id: string, pc: RTCPeerConnection): Promise<void> {
  const queue = pendingIce.get(id);
  if (!queue?.length) return;
  pendingIce.delete(id);
  for (const candidate of queue) {
    if (peers.get(id) !== pc) return;
    await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
  }
}

function teardown(emitStop: boolean): void {
  clearIdleTimer();
  const roomId = activeRoomId;
  activeRoomId = null;
  activeAuthToken = "";
  hasStreamToken = false;
  streamLive = false;
  if (emitStop && socket?.connected && roomId) socket.emit("webrtc:stop-stream", { roomId });

  const currentStream = stream;
  stream = null;
  for (const id of Array.from(peers.keys())) closePeer(id);
  pendingIce.clear();

  for (const track of currentStream?.getTracks() ?? []) {
    track.onended = null;
    track.stop();
  }
  if (audioCtx) {
    void audioCtx.close().catch(() => {});
    audioCtx = null;
  }
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
  activeIceServers = DEFAULT_ICE_SERVERS;
}

function endAndNotify(reason: string): void {
  if (!stream && !socket && !activeRoomId) return;
  teardown(true);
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

async function sendOffer(viewerSocketId: string, pc: RTCPeerConnection, iceRestart = false): Promise<void> {
  if (iceRestart) {
    if (!socket?.connected || peers.get(viewerSocketId) !== pc) return;
    pc.restartIce();
  }
  const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
  if (peers.get(viewerSocketId) !== pc || (iceRestart && !socket?.connected)) return;
  await pc.setLocalDescription(offer);
  socket?.emit("webrtc:offer", { targetSocketId: viewerSocketId, sdp: pc.localDescription });
}

async function createPeerOffer(viewerSocketId: string): Promise<void> {
  if (!stream || !socket) return;
  closePeer(viewerSocketId);
  const pc = new RTCPeerConnection({ iceServers: activeIceServers });
  peers.set(viewerSocketId, pc);
  syncIdleTimer();
  for (const track of stream.getTracks()) pc.addTrack(track, stream);
  await applySenderParams(pc, currentFps);
  pc.onicecandidate = (e) => {
    if (!e.candidate || !socket?.connected) return;
    socket.emit("webrtc:ice-candidate", { targetSocketId: viewerSocketId, candidate: e.candidate.toJSON() });
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "closed") closePeer(viewerSocketId);
    else if (pc.connectionState === "failed" && socket?.connected) {
      void sendOffer(viewerSocketId, pc, true).catch(() => {});
    }
  };
  await sendOffer(viewerSocketId, pc);
}

function attachSocketListeners(sock: Socket, roomId: string): void {
  sock.on("connect", () => {
    if (!activeRoomId || !stream) return;
    sock.emit("room:join", { roomId });
    sock.emit("webrtc:start-stream", { roomId });
    sock.emit("control:host-ready", { roomId, ready: true });
    for (const id of Array.from(peers.keys())) closePeer(id);
    pendingIce.clear();
  });
  sock.on("webrtc:stream-state", (p?: { isLive?: boolean }) => {
    if (p?.isLive) streamLive = true;
    else if (streamLive) endAndNotify("stream_state_idle");
  });
  sock.on("webrtc:stream-token", (p?: { roomId?: string; streamToken?: string }) => {
    if (p?.roomId === activeRoomId && typeof p.streamToken === "string" && p.streamToken.length > 0) {
      activeAuthToken = p.streamToken;
      hasStreamToken = true;
    }
  });
  sock.on("webrtc:viewer-ready", (p?: { viewerSocketId?: string }) => {
    const id = p?.viewerSocketId;
    if (id) void createPeerOffer(id).catch(() => closePeer(id));
  });
  sock.on("webrtc:answer", (p?: { fromSocketId?: string; sdp?: RTCSessionDescriptionInit }) => {
    const pc = p?.fromSocketId ? peers.get(p.fromSocketId) : undefined;
    if (!pc || !p?.fromSocketId || !p.sdp) return;
    const fromId = p.fromSocketId;
    void pc
      .setRemoteDescription(new RTCSessionDescription(p.sdp))
      .then(() => flushPendingIce(fromId, pc))
      .catch(() => {});
  });
  sock.on("webrtc:ice-candidate", (p?: { fromSocketId?: string; candidate?: RTCIceCandidateInit }) => {
    const fromId = p?.fromSocketId;
    const candidate = p?.candidate;
    if (!fromId || !candidate) return;
    const pc = peers.get(fromId);
    if (pc?.remoteDescription) {
      void pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      return;
    }
    const queue = pendingIce.get(fromId);
    if (queue) queue.push(candidate);
    else pendingIce.set(fromId, [candidate]);
  });
  sock.on("webrtc:viewer-left", (p?: { viewerSocketId?: string }) => {
    if (p?.viewerSocketId) closePeer(p.viewerSocketId);
  });
  sock.on("webrtc:stream-rejected", () => endAndNotify("stream_rejected"));
  sock.on("webrtc:stop-stream", (p?: { roomId?: string }) => {
    if (activeRoomId && p?.roomId === activeRoomId) endAndNotify("stop_stream_event");
  });
  sock.on("control:input", (p?: { input?: RemoteInputEvent }) => {
    if (p?.input) notifyBackground({ type: "OFFSCREEN_INPUT", input: p.input });
  });
  sock.on("control:state", (p?: { controllerSocketId?: string | null }) => {
    notifyBackground({
      type: "OFFSCREEN_CONTROL_STATE",
      controllerSocketId: p?.controllerSocketId ?? null,
      streamAspect: getStreamAspect(),
    });
  });
}

async function handleStart(msg: Extract<OffscreenRequest, { type: "OFFSCREEN_START" }>): Promise<OffscreenResponse> {
  teardown(true);
  currentFps = 30;
  activeRoomId = msg.roomId;
  activeAuthToken = msg.accessToken;
  hasStreamToken = false;
  const constraints = {
    audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: msg.streamId } },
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
    [stream, activeIceServers] = await Promise.all([
      navigator.mediaDevices.getUserMedia(constraints),
      fetchIceServers(msg.serverUrl, msg.accessToken),
    ]);
  } catch (err) {
    teardown(false);
    return { ok: false, error: err instanceof Error ? err.message : "Failed to capture tab media." };
  }
  const videoTrack = getVideoTrack();
  if (videoTrack) {
    videoTrack.contentHint = "motion";
    void videoTrack.applyConstraints({ frameRate: { ideal: 30, max: 30 } }).catch(() => {});
    videoTrack.onended = () => endAndNotify("track_ended");
  }
  if (stream.getAudioTracks().length > 0) {
    audioCtx = new AudioContext();
    audioCtx.createMediaStreamSource(stream).connect(audioCtx.destination);
  }
  socket = io(msg.serverUrl, {
    auth: (cb) => cb({ token: activeAuthToken }),
    transports: ["websocket"],
  });
  attachSocketListeners(socket, msg.roomId);
  syncIdleTimer();
  return { ok: true };
}

async function routeMessage(msg: OffscreenRequest): Promise<OffscreenResponse> {
  switch (msg.type) {
    case "OFFSCREEN_START":
      return handleStart(msg);
    case "OFFSCREEN_SET_FPS":
      currentFps = msg.fps;
      await getVideoTrack()?.applyConstraints({ frameRate: { ideal: msg.fps, max: msg.fps } }).catch(() => {});
      await Promise.all(Array.from(peers.values()).map((pc) => applySenderParams(pc, msg.fps)));
      return { ok: true };
    case "OFFSCREEN_UPDATE_TOKEN":
      if (!hasStreamToken && typeof msg.accessToken === "string" && msg.accessToken.length > 0) {
        activeAuthToken = msg.accessToken;
      }
      return { ok: true };
    default:
      teardown(true);
      return { ok: true };
  }
}

chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
  const msg = raw as OffscreenRequest | undefined;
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
