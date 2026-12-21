import { useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { setExtensionStreamFps, stopExtensionSession } from "../lib/extensionBridge";

const ICE_CACHE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
];

interface StreamStatePayload {
  isLive?: unknown;
  hostSocketId?: unknown;
  hostUserId?: unknown;
}

interface ViewerReadyPayload {
  viewerSocketId?: unknown;
}

interface ViewerLeftPayload {
  viewerSocketId?: unknown;
}

interface StreamErrorPayload {
  message?: unknown;
}

interface SdpPayload {
  fromSocketId?: unknown;
  sdp?: unknown;
}

interface IcePayload {
  fromSocketId?: unknown;
  candidate?: unknown;
}

type FocusBehavior = "focus-capturing-application" | "focus-captured-surface" | "no-focus-change";
interface CaptureControllerLike {
  setFocusBehavior(behavior: FocusBehavior): void;
}
type CaptureControllerCtor = new () => CaptureControllerLike;

type CaptureMode = "display" | "tab" | null;

interface TabCaptureTrackMandatory {
  chromeMediaSource: "tab";
  chromeMediaSourceId: string;
  maxWidth?: number;
  maxHeight?: number;
  maxFrameRate?: number;
}

interface TabCaptureConstraints {
  audio: { mandatory: Pick<TabCaptureTrackMandatory, "chromeMediaSource" | "chromeMediaSourceId"> };
  video: { mandatory: TabCaptureTrackMandatory };
}

interface LowLatencyReceiver {
  jitterBufferTarget?: number | null;
  playoutDelayHint?: number;
}

export interface UseWebRTCStreamResult {
  stream: MediaStream | null;
  isLive: boolean;
  isStarting: boolean;
  isLocalHost: boolean;
  captureMode: CaptureMode;
  fps: 30 | 60;
  error: string | null;
  startStream: () => Promise<void>;
  startTabCaptureStream: (streamId: string) => Promise<void>;
  setFps: (nextFps: 30 | 60) => Promise<void>;
  stopStream: () => void;
}

async function applyVideoSenderParams(pc: RTCPeerConnection, targetFps: 30 | 60): Promise<void> {
  const videoSender = pc.getSenders().find((s) => s.track?.kind === "video");
  if (!videoSender) return;
  const params = videoSender.getParameters();
  if (!params.encodings?.length) params.encodings = [{}];
  params.encodings[0].maxBitrate = targetFps === 60 ? 8_000_000 : 5_000_000;
  params.encodings[0].maxFramerate = targetFps;
  params.encodings[0].scaleResolutionDownBy = 1;
  params.degradationPreference = "maintain-resolution";
  try {
    await videoSender.setParameters(params);
  } catch (err) {
    console.warn("[webrtc] setParameters failed:", err);
  }
}

async function flushIceQueue(
  pc: RTCPeerConnection,
  peerId: string,
  queues: Map<string, RTCIceCandidateInit[]>,
): Promise<void> {
  const pending = queues.get(peerId);
  if (!pending?.length) return;
  queues.delete(peerId);
  for (const candidate of pending) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // Ignore stale or incompatible ICE candidates
    }
  }
}

function queueIceCandidate(
  peerId: string,
  candidate: RTCIceCandidateInit,
  queues: Map<string, RTCIceCandidateInit[]>,
): void {
  const list = queues.get(peerId);
  if (list) list.push(candidate);
  else queues.set(peerId, [candidate]);
}

function isSdpInit(value: unknown): value is RTCSessionDescriptionInit {
  return typeof value === "object" && value !== null && "type" in value && "sdp" in value;
}

function isIceInit(value: unknown): value is RTCIceCandidateInit {
  return typeof value === "object" && value !== null && "candidate" in value;
}

function stopMediaTracks(media: MediaStream | null, onEnded: () => void): void {
  if (!media) return;
  for (const track of media.getTracks()) {
    track.removeEventListener("ended", onEnded);
    track.stop();
  }
}

export function useWebRTCStream(
  socket: Socket,
  roomId: string | null,
  currentUserId: string | null,
  accessToken: string | null,
  serverUrl: string,
): UseWebRTCStreamResult {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [isLive, setIsLive] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isDisplayHost, setIsDisplayHost] = useState(false);
  const [isOffscreenHost, setIsOffscreenHost] = useState(false);
  const [fps, setFpsState] = useState<30 | 60>(30);
  const [error, setError] = useState<string | null>(null);

  const isLocalHost = isDisplayHost || isOffscreenHost;
  const captureMode: CaptureMode = isOffscreenHost ? "tab" : isDisplayHost ? "display" : null;

  const localStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const isDisplayHostRef = useRef(false);
  const isOffscreenHostRef = useRef(false);
  const isStartingRef = useRef(false);
  const fpsRef = useRef<30 | 60>(30);
  const roomIdRef = useRef<string | null>(roomId);
  const currentUserIdRef = useRef<string | null>(currentUserId);
  const hostPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const statsTimersRef = useRef<Map<string, number>>(new Map());
  const viewerPcRef = useRef<RTCPeerConnection | null>(null);
  const activeHostSocketIdRef = useRef<string | null>(null);
  const lastReadyRequestRef = useRef<{ hostId: string; at: number } | null>(null);
  const disconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewerPendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const viewerRetryTimerRef = useRef<number | null>(null);
  const isLiveRef = useRef(false);
  const iceQueuesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const iceCacheRef = useRef<{ servers: RTCIceServer[]; expiresAt: number } | null>(null);
  const stopRef = useRef<() => void>(() => undefined);

  const getIceServers = useCallback(async (): Promise<RTCIceServer[]> => {
    const cached = iceCacheRef.current;
    if (cached && Date.now() < cached.expiresAt) return cached.servers;
    if (!accessToken || !serverUrl) return DEFAULT_ICE_SERVERS;
    try {
      const res = await fetch(`${serverUrl.replace(/\/+$/, "")}/api/ice-servers`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return DEFAULT_ICE_SERVERS;
      const data = (await res.json()) as { iceServers?: RTCIceServer[] };
      if (!Array.isArray(data.iceServers) || data.iceServers.length === 0) {
        return DEFAULT_ICE_SERVERS;
      }
      iceCacheRef.current = { servers: data.iceServers, expiresAt: Date.now() + ICE_CACHE_TTL_MS };
      return data.iceServers;
    } catch {
      return DEFAULT_ICE_SERVERS;
    }
  }, [accessToken, serverUrl]);

  useEffect(() => {
    isLiveRef.current = isLive;
  }, [isLive]);

  const clearDisconnectTimer = useCallback(() => {
    if (disconnectTimerRef.current === null) return;
    clearTimeout(disconnectTimerRef.current);
    disconnectTimerRef.current = null;
  }, []);

  const clearViewerRetryTimer = useCallback(() => {
    if (viewerRetryTimerRef.current === null) return;
    window.clearTimeout(viewerRetryTimerRef.current);
    viewerRetryTimerRef.current = null;
  }, []);

  useEffect(() => {
    roomIdRef.current = roomId;
  }, [roomId]);

  useEffect(() => {
    currentUserIdRef.current = currentUserId;
  }, [currentUserId]);

  const setOffscreenHostFlag = useCallback((next: boolean) => {
    isOffscreenHostRef.current = next;
    setIsOffscreenHost(next);
  }, []);

  const resetViewerPeer = useCallback(() => {
    clearViewerRetryTimer();
    clearDisconnectTimer();
    viewerPcRef.current?.close();
    viewerPcRef.current = null;
    activeHostSocketIdRef.current = null;
    viewerPendingIceRef.current = [];
    setStream(null);
  }, [clearDisconnectTimer, clearViewerRetryTimer]);

  const requestFreshStream = useCallback(
    (hostSocketId: string) => {
      const activeRoom = roomIdRef.current;
      if (!activeRoom || !socket.connected || isDisplayHostRef.current) return;
      const last = lastReadyRequestRef.current;
      if (last?.hostId === hostSocketId && Date.now() - last.at < 1500) return;

      resetViewerPeer();
      activeHostSocketIdRef.current = hostSocketId;
      lastReadyRequestRef.current = { hostId: hostSocketId, at: Date.now() };
      socket.emit("webrtc:viewer-ready", { roomId: activeRoom });
    },
    [resetViewerPeer, socket],
  );

  const closeAllPeers = useCallback(() => {
    resetViewerPeer();
    for (const timer of statsTimersRef.current.values()) window.clearInterval(timer);
    statsTimersRef.current.clear();
    for (const pc of hostPeersRef.current.values()) pc.close();
    hostPeersRef.current.clear();
    iceQueuesRef.current.clear();
  }, [resetViewerPeer]);

  const closeAudioContext = useCallback(() => {
    void audioCtxRef.current?.close();
    audioCtxRef.current = null;
  }, []);

  const resetLocalState = useCallback(
    (emitStop: boolean) => {
      const wasDisplayHost = isDisplayHostRef.current;
      const wasOffscreenHost = isOffscreenHostRef.current;
      stopMediaTracks(localStreamRef.current, stopRef.current);
      localStreamRef.current = null;
      closeAudioContext();
      isDisplayHostRef.current = false;
      isOffscreenHostRef.current = false;
      isStartingRef.current = false;
      closeAllPeers();
      if (emitStop && wasDisplayHost && !wasOffscreenHost && socket.connected) {
        socket.emit("webrtc:stop-stream", { roomId: roomIdRef.current });
      }
      fpsRef.current = 30;
      setStream(null);
      setIsDisplayHost(false);
      setIsOffscreenHost(false);
      setIsLive(false);
      setIsStarting(false);
      setFpsState(30);
    },
    [closeAllPeers, closeAudioContext, socket],
  );

  const stopStream = useCallback(() => {
    setError(null);
    if (isOffscreenHostRef.current) {
      void stopExtensionSession();
      if (socket.connected && roomIdRef.current) {
        socket.emit("webrtc:stop-stream", { roomId: roomIdRef.current });
      }
      setOffscreenHostFlag(false);
      closeAllPeers();
      setStream(null);
      setIsLive(false);
      fpsRef.current = 30;
      setFpsState(30);
      return;
    }
    resetLocalState(true);
  }, [closeAllPeers, resetLocalState, setOffscreenHostFlag, socket]);

  useEffect(() => {
    stopRef.current = stopStream;
  }, [stopStream]);

  const activateLocalStream = useCallback(
    (media: MediaStream, activeRoom: string) => {
      const videoTrack = media.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.contentHint = "motion";
        videoTrack.addEventListener("ended", stopRef.current);
      }
      closeAllPeers();
      localStreamRef.current = media;
      isDisplayHostRef.current = true;
      setOffscreenHostFlag(false);
      fpsRef.current = 30;
      setStream(media);
      setIsDisplayHost(true);
      setIsLive(true);
      setFpsState(30);
      socket.emit("webrtc:start-stream", { roomId: activeRoom });
    },
    [closeAllPeers, setOffscreenHostFlag, socket],
  );

  const setFps = useCallback(async (nextFps: 30 | 60) => {
    if (isOffscreenHostRef.current) {
      fpsRef.current = nextFps;
      setFpsState(nextFps);
      await setExtensionStreamFps(nextFps);
      return;
    }
    const videoTrack = localStreamRef.current?.getVideoTracks()[0];
    if (!isDisplayHostRef.current || !videoTrack) return;
    fpsRef.current = nextFps;
    setFpsState(nextFps);
    await videoTrack.applyConstraints({ frameRate: { ideal: nextFps, max: nextFps } }).catch(() => {});
    await Promise.all(
      Array.from(hostPeersRef.current.values(), (pc) => applyVideoSenderParams(pc, nextFps)),
    );
  }, []);

  const startStream = useCallback(async () => {
    const activeRoom = roomIdRef.current;
    if (!activeRoom || isDisplayHostRef.current || isOffscreenHostRef.current || isStartingRef.current) return;
    isStartingRef.current = true;
    setIsStarting(true);
    setError(null);

    try {
      const controllerCtor =
        "CaptureController" in window
          ? (window as Window & { CaptureController?: CaptureControllerCtor }).CaptureController
          : undefined;
      const controller = controllerCtor ? new controllerCtor() : undefined;
      const media = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1920, max: 1920 },
          height: { ideal: 1080, max: 1080 },
          frameRate: { ideal: 30, max: 60 },
        },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        systemAudio: "include",
        selfBrowserSurface: "exclude",
        surfaceSwitching: "include",
        ...(controller ? { controller } : {}),
      } as DisplayMediaStreamOptions);

      if (controller) {
        try {
          controller.setFocusBehavior("no-focus-change");
        } catch {
          // Ignore unsupported focus behavior on this browser/surface
        }
      }

      if (roomIdRef.current !== activeRoom) {
        stopMediaTracks(media, stopRef.current);
        return;
      }

      activateLocalStream(media, activeRoom);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Screen capture cancelled.";
      setError(message);
    } finally {
      isStartingRef.current = false;
      setIsStarting(false);
    }
  }, [activateLocalStream]);

  const startTabCaptureStream = useCallback(
    async (streamId: string) => {
      const activeRoom = roomIdRef.current;
      if (!activeRoom || isDisplayHostRef.current || isOffscreenHostRef.current || isStartingRef.current) return;
      isStartingRef.current = true;
      setIsStarting(true);
      setError(null);

      try {
        const constraints: TabCaptureConstraints = {
          audio: {
            mandatory: {
              chromeMediaSource: "tab",
              chromeMediaSourceId: streamId,
            },
          },
          video: {
            mandatory: {
              chromeMediaSource: "tab",
              chromeMediaSourceId: streamId,
              maxWidth: 1920,
              maxHeight: 1080,
              maxFrameRate: 60,
            },
          },
        };
        const media = await navigator.mediaDevices.getUserMedia(
          constraints as unknown as MediaStreamConstraints,
        );

        if (roomIdRef.current !== activeRoom) {
          stopMediaTracks(media, stopRef.current);
          return;
        }

        const videoTrack = media.getVideoTracks()[0];
        if (videoTrack) {
          videoTrack.applyConstraints({ frameRate: { ideal: 30, max: 30 } }).catch(() => {});
        }

        const audioTrack = media.getAudioTracks()[0];
        if (audioTrack) {
          closeAudioContext();
          const ctx = new AudioContext();
          ctx.createMediaStreamSource(new MediaStream([audioTrack])).connect(ctx.destination);
          audioCtxRef.current = ctx;
        }

        activateLocalStream(media, activeRoom);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Tab capture failed.";
        setError(message);
      } finally {
        isStartingRef.current = false;
        setIsStarting(false);
      }
    },
    [activateLocalStream, closeAudioContext],
  );

  useEffect(() => {
    if (!roomId) {
      resetLocalState(true);
      return;
    }

    const clearStatsTimer = (peerId: string) => {
      const timer = statsTimersRef.current.get(peerId);
      if (timer !== undefined) {
        window.clearInterval(timer);
        statsTimersRef.current.delete(peerId);
      }
    };

    const createHostPeer = async (viewerSocketId: string) => {
      const media = localStreamRef.current;
      if (!isDisplayHostRef.current || !media) return;

      clearStatsTimer(viewerSocketId);
      hostPeersRef.current.get(viewerSocketId)?.close();
      iceQueuesRef.current.delete(viewerSocketId);

      const iceServers = await getIceServers();
      if (!isDisplayHostRef.current || !localStreamRef.current) return;
      const pc = new RTCPeerConnection({ iceServers });
      hostPeersRef.current.set(viewerSocketId, pc);

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          socket.emit("webrtc:ice-candidate", {
            targetSocketId: viewerSocketId,
            candidate: e.candidate.toJSON(),
          });
        }
      };
      pc.oniceconnectionstatechange = () => {
        const state = pc.iceConnectionState;
        if (state === "failed" || state === "disconnected") {
          console.warn(`[webrtc] host iceConnectionState=${state} peer=${viewerSocketId}`);
        }
      };
      pc.onconnectionstatechange = () => {
        if (hostPeersRef.current.get(viewerSocketId) !== pc) return;
        if (pc.connectionState === "connected") {
          clearStatsTimer(viewerSocketId);
          const timer = window.setInterval(() => {
            void pc.getStats().then((stats) => {
              stats.forEach((report) => {
                if (report.type === "outbound-rtp" && report.kind === "video") {
                  console.log(
                    "[WebRTC Quality]",
                    `${report.frameWidth}x${report.frameHeight} @ ${report.framesPerSecond ?? 0}fps | limit: ${report.qualityLimitationReason}`,
                  );
                }
              });
            });
          }, 5000);
          statsTimersRef.current.set(viewerSocketId, timer);
          return;
        }
        if (pc.connectionState !== "failed" && pc.connectionState !== "closed") return;
        clearStatsTimer(viewerSocketId);
        pc.close();
        hostPeersRef.current.delete(viewerSocketId);
        iceQueuesRef.current.delete(viewerSocketId);
      };

      for (const track of media.getTracks()) pc.addTrack(track, media);

      await applyVideoSenderParams(pc, fpsRef.current);

      try {
        const offer = await pc.createOffer();
        if (hostPeersRef.current.get(viewerSocketId) !== pc) return;
        await pc.setLocalDescription(offer);
        if (pc.localDescription) {
          socket.emit("webrtc:offer", {
            targetSocketId: viewerSocketId,
            sdp: pc.localDescription,
          });
        }
      } catch {
        pc.close();
        if (hostPeersRef.current.get(viewerSocketId) === pc) {
          hostPeersRef.current.delete(viewerSocketId);
        }
      }
    };

    const onStreamState = (payload: StreamStatePayload) => {
      const live = Boolean(payload?.isLive);
      const hostSocketId = typeof payload?.hostSocketId === "string" ? payload.hostSocketId : null;
      const hostUserId = typeof payload?.hostUserId === "string" ? payload.hostUserId : null;

      if (!live || !hostSocketId) {
        if (isDisplayHostRef.current) {
          resetLocalState(false);
          return;
        }
        resetViewerPeer();
        setOffscreenHostFlag(false);
        iceQueuesRef.current.clear();
        isLiveRef.current = false;
        setStream(null);
        setIsLive(false);
        setError(null);
        return;
      }

      isLiveRef.current = true;
      setIsLive(true);
      if (hostSocketId === socket.id) return;

      const isOffscreen = Boolean(currentUserIdRef.current && hostUserId === currentUserIdRef.current);
      setOffscreenHostFlag(isOffscreen);

      if (isDisplayHostRef.current) {
        stopMediaTracks(localStreamRef.current, stopRef.current);
        localStreamRef.current = null;
        isDisplayHostRef.current = false;
        setIsDisplayHost(false);
      }

      const activePc = viewerPcRef.current;
      const iceState = activePc?.iceConnectionState;
      const needsHandshake =
        !activePc ||
        activeHostSocketIdRef.current !== hostSocketId ||
        iceState === "failed" ||
        iceState === "disconnected" ||
        iceState === "closed";
      if (needsHandshake) {
        requestFreshStream(hostSocketId);
      }
    };

    const onViewerReady = (payload: ViewerReadyPayload) => {
      if (typeof payload?.viewerSocketId !== "string" || !payload.viewerSocketId) return;
      void createHostPeer(payload.viewerSocketId);
    };

    const onViewerLeft = (payload: ViewerLeftPayload) => {
      const viewerId = typeof payload?.viewerSocketId === "string" ? payload.viewerSocketId : null;
      if (!viewerId) return;
      clearStatsTimer(viewerId);
      const pc = hostPeersRef.current.get(viewerId);
      if (pc) {
        pc.close();
        hostPeersRef.current.delete(viewerId);
      }
      iceQueuesRef.current.delete(viewerId);
    };

    const onRoomFull = (payload?: StreamErrorPayload) => {
      const message =
        typeof payload?.message === "string" && payload.message.trim()
          ? payload.message.trim()
          : "Room stream is full (max 5 viewers)";
      resetViewerPeer();
      setStream(null);
      setError(message);
    };

    const onStreamRejected = (payload?: StreamErrorPayload) => {
      const message =
        typeof payload?.message === "string" && payload.message.trim()
          ? payload.message.trim()
          : "Another user is already streaming in this room.";
      resetLocalState(false);
      setError(message);
    };

    const scheduleViewerReconnect = () => {
      if (viewerRetryTimerRef.current !== null) return;
      viewerRetryTimerRef.current = window.setTimeout(() => {
        viewerRetryTimerRef.current = null;
        if (!isLiveRef.current || !roomIdRef.current || !socket.connected || isDisplayHostRef.current) {
          return;
        }
        resetViewerPeer();
        socket.emit("webrtc:viewer-ready", { roomId: roomIdRef.current });
      }, 500);
    };

    const onOffer = async (payload: SdpPayload) => {
      if (isDisplayHostRef.current) return;
      const fromId = typeof payload?.fromSocketId === "string" ? payload.fromSocketId : null;
      if (!fromId || !isSdpInit(payload?.sdp)) return;

      resetViewerPeer();
      const iceServers = await getIceServers();
      if (isDisplayHostRef.current) return;
      const pc = new RTCPeerConnection({ iceServers });
      viewerPcRef.current = pc;
      activeHostSocketIdRef.current = fromId;

      pc.ontrack = (e) => {
        const receiver = e.receiver as LowLatencyReceiver;
        try {
          receiver.jitterBufferTarget = 0;
          receiver.playoutDelayHint = 0;
        } catch {
          // Ignore unsupported low-latency receiver hints on this browser
        }
        const incoming = e.streams[0] ?? new MediaStream([e.track]);
        setError(null);
        setStream((prev) => (prev === incoming ? new MediaStream(incoming.getTracks()) : incoming));
      };
      pc.onicecandidate = (e) => {
        if (e.candidate) {
          socket.emit("webrtc:ice-candidate", {
            targetSocketId: fromId,
            candidate: e.candidate.toJSON(),
          });
        }
      };
      pc.oniceconnectionstatechange = () => {
        const state = pc.iceConnectionState;
        if (state === "connected" || state === "completed") {
          clearDisconnectTimer();
          return;
        }
        if (state === "disconnected") {
          console.warn(`[webrtc] viewer iceConnectionState=disconnected host=${fromId}`);
          if (disconnectTimerRef.current !== null) return;
          disconnectTimerRef.current = setTimeout(() => {
            disconnectTimerRef.current = null;
            const currentState = pc.iceConnectionState;
            const hostId = activeHostSocketIdRef.current;
            if (
              viewerPcRef.current !== pc ||
              (currentState !== "disconnected" && currentState !== "failed") ||
              !socket.connected ||
              !hostId
            ) {
              return;
            }
            requestFreshStream(hostId);
          }, 4000);
          return;
        }
        if (state !== "failed") return;
        console.warn(`[webrtc] viewer iceConnectionState=failed host=${fromId}`);
        clearDisconnectTimer();
        if (viewerPcRef.current === pc && socket.connected && activeHostSocketIdRef.current) {
          requestFreshStream(activeHostSocketIdRef.current);
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState !== "failed" && pc.connectionState !== "closed") return;
        if (viewerPcRef.current !== pc) return;
        const shouldRetry = pc.connectionState === "failed";
        resetViewerPeer();
        setStream(null);
        if (shouldRetry) scheduleViewerReconnect();
      };

      try {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const buffered = viewerPendingIceRef.current;
        viewerPendingIceRef.current = [];
        for (const candidate of buffered) {
          if (viewerPcRef.current !== pc) return;
          await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => undefined);
        }
        const answer = await pc.createAnswer();
        if (viewerPcRef.current !== pc) return;
        await pc.setLocalDescription(answer);
        if (pc.localDescription) {
          socket.emit("webrtc:answer", {
            targetSocketId: fromId,
            sdp: pc.localDescription,
          });
        }
      } catch {
        if (viewerPcRef.current === pc) {
          pc.close();
          viewerPcRef.current = null;
          activeHostSocketIdRef.current = null;
        }
      }
    };

    const onAnswer = async (payload: SdpPayload) => {
      const fromId = typeof payload?.fromSocketId === "string" ? payload.fromSocketId : null;
      if (!fromId || !isSdpInit(payload?.sdp)) return;
      const pc = hostPeersRef.current.get(fromId);
      if (!pc) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        await flushIceQueue(pc, fromId, iceQueuesRef.current);
      } catch {
        // Ignore late or duplicate answer
      }
    };

    const onIceCandidate = (payload: IcePayload) => {
      const fromId = typeof payload?.fromSocketId === "string" ? payload.fromSocketId : null;
      if (!fromId || !isIceInit(payload?.candidate)) return;
      if (isDisplayHostRef.current) {
        const hostPc = hostPeersRef.current.get(fromId);
        if (!hostPc || !hostPc.remoteDescription) {
          queueIceCandidate(fromId, payload.candidate, iceQueuesRef.current);
          return;
        }
        void hostPc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => undefined);
        return;
      }
      const viewerPc = viewerPcRef.current;
      if (viewerPc?.remoteDescription) {
        void viewerPc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => undefined);
        return;
      }
      viewerPendingIceRef.current.push(payload.candidate);
    };

    const requestState = () => {
      activeHostSocketIdRef.current = null;
      lastReadyRequestRef.current = null;
      resetViewerPeer();
      socket.emit("webrtc:request-state", { roomId });
    };

    const onHostReconnected = (payload?: { roomId?: unknown; hostSocketId?: unknown }) => {
      if (payload?.roomId && payload.roomId !== roomId) return;
      const hostId =
        typeof payload?.hostSocketId === "string"
          ? payload.hostSocketId
          : activeHostSocketIdRef.current;
      if (!hostId) {
        socket.emit("webrtc:request-state", { roomId });
        return;
      }
      requestFreshStream(hostId);
    };

    socket.on("webrtc:stream-state", onStreamState);
    socket.on("webrtc:host-reconnected", onHostReconnected);
    socket.on("webrtc:viewer-ready", onViewerReady);
    socket.on("webrtc:viewer-left", onViewerLeft);
    socket.on("webrtc:room-full", onRoomFull);
    socket.on("webrtc:stream-rejected", onStreamRejected);
    socket.on("webrtc:offer", onOffer);
    socket.on("webrtc:answer", onAnswer);
    socket.on("webrtc:ice-candidate", onIceCandidate);
    socket.on("connect", requestState);

    if (socket.connected) requestState();

    return () => {
      clearViewerRetryTimer();
      clearDisconnectTimer();
      socket.off("webrtc:stream-state", onStreamState);
      socket.off("webrtc:host-reconnected", onHostReconnected);
      socket.off("webrtc:viewer-ready", onViewerReady);
      socket.off("webrtc:viewer-left", onViewerLeft);
      socket.off("webrtc:room-full", onRoomFull);
      socket.off("webrtc:stream-rejected", onStreamRejected);
      socket.off("webrtc:offer", onOffer);
      socket.off("webrtc:answer", onAnswer);
      socket.off("webrtc:ice-candidate", onIceCandidate);
      socket.off("connect", requestState);
      if (isOffscreenHostRef.current) {
        closeAllPeers();
        setOffscreenHostFlag(false);
        setStream(null);
        setIsLive(false);
        return;
      }
      resetLocalState(true);
    };
  }, [clearDisconnectTimer, clearViewerRetryTimer, closeAllPeers, getIceServers, requestFreshStream, resetLocalState, resetViewerPeer, roomId, setOffscreenHostFlag, socket]);

  useEffect(() => {
    if (!isLive || isDisplayHost || stream || !roomId) return;

    let retries = 0;
    const timer = window.setInterval(() => {
      if (retries >= 5) {
        window.clearInterval(timer);
        return;
      }
      if (!socket.connected || viewerPcRef.current?.connectionState === "connected") return;
      const hostId = activeHostSocketIdRef.current;
      if (!hostId) return;
      retries += 1;
      requestFreshStream(hostId);
    }, 3000);

    return () => window.clearInterval(timer);
  }, [isLive, isDisplayHost, stream, roomId, requestFreshStream, socket]);

  return {
    stream,
    isLive,
    isStarting,
    isLocalHost,
    captureMode,
    fps,
    error,
    startStream,
    startTabCaptureStream,
    setFps,
    stopStream,
  };
}
