import { useCallback, useEffect, useRef, useState } from "react";
import { Maximize2, Volume2, VolumeX } from "lucide-react";
import { WHEP_URL } from "../lib/config";
import { socket } from "../lib/socket";
import type { FpsMode, Role, Room } from "../types";

interface StreamStageProps {
  room: Room;
  onToggleLive: (live: boolean) => void;
  role: Role;
  fps: FpsMode;
  isController: boolean;
  virtualCursor: { nx: number; ny: number };
  reconnectSignal?: number;
}

type LowLatencyReceiver = RTCRtpReceiver & {
  playoutDelayHint?: number;
  jitterBufferTarget?: number;
};

interface VideoBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

const KEY_TO_VK: Record<string, number> = {
  Backspace: 0x08,
  Enter: 0x0d,
  Escape: 0x1b,
  " ": 0x20,
  ArrowLeft: 0x25,
  ArrowUp: 0x26,
  ArrowRight: 0x27,
  ArrowDown: 0x28,
  f: 0x46,
  j: 0x4a,
  k: 0x4b,
  l: 0x4c,
  m: 0x4d,
};

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
];

function parseIceServersFromLinkHeader(header: string | null): RTCIceServer[] {
  if (!header) return [];
  const servers: RTCIceServer[] = [];

  for (const entry of header.split(/,(?=\s*<)/)) {
    const urlMatch = entry.match(/<([^>]+)>/);
    if (!urlMatch || !/;\s*rel=["']?ice-server["']?/i.test(entry)) continue;

    const server: RTCIceServer = { urls: urlMatch[1].trim() };
    const usernameMatch = entry.match(/;\s*username=(?:"([^"]*)"|([^;\s]*))/i);
    const credentialMatch = entry.match(/;\s*credential=(?:"([^"]*)"|([^;\s]*))/i);
    const username = usernameMatch?.[1] ?? usernameMatch?.[2];
    const credential = credentialMatch?.[1] ?? credentialMatch?.[2];

    if (username) server.username = username;
    if (credential) server.credential = credential;
    servers.push(server);
  }

  return servers;
}

function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 2000): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", onState);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === "complete") finish();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    pc.addEventListener("icegatheringstatechange", onState);
  });
}

function computeVideoBox(video: HTMLVideoElement): VideoBox {
  const rect = video.getBoundingClientRect();
  if (!rect.width || !rect.height) return { left: 0, top: 0, width: 0, height: 0 };

  const vw = video.videoWidth || rect.width;
  const vh = video.videoHeight || rect.height;
  const videoRatio = vw / vh;
  const rectRatio = rect.width / rect.height;

  if (videoRatio > rectRatio) {
    const height = rect.width / videoRatio;
    return { left: 0, top: (rect.height - height) / 2, width: rect.width, height };
  }
  const width = rect.height * videoRatio;
  return { left: (rect.width - width) / 2, top: 0, width, height: rect.height };
}

function getNormalizedPoint(
  video: HTMLVideoElement,
  clientX: number,
  clientY: number,
): { nx: number; ny: number } | null {
  const rect = video.getBoundingClientRect();
  const box = computeVideoBox(video);
  if (!box.width || !box.height) return null;

  const nx = Math.min(Math.max((clientX - rect.left - box.left) / box.width, 0), 1);
  const ny = Math.min(Math.max((clientY - rect.top - box.top) / box.height, 0), 1);
  return { nx, ny };
}

type StreamStatus = "connecting" | "live" | "offline";

export function StreamStage({
  room,
  onToggleLive,
  role,
  fps,
  isController,
  virtualCursor,
  reconnectSignal = 0,
}: StreamStageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const resourceUrlRef = useRef<string | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const prevFpsRef = useRef<FpsMode>(fps);
  const lastMoveRef = useRef(0);

  const [status, setStatus] = useState<StreamStatus>("connecting");
  const [muted, setMuted] = useState(true);
  const [volume, setVolume] = useState(0.8);
  const [attempt, setAttempt] = useState(0);
  const [videoBox, setVideoBox] = useState<VideoBox>({ left: 0, top: 0, width: 0, height: 0 });
  const [portalActive, setPortalActive] = useState(false);
  const [portalPos, setPortalPos] = useState<{ nx: number; ny: number } | null>(null);

  const roomId = room.id;
  const isLive = room.is_live;
  const whepUrl = room.whep_url || WHEP_URL;
  const canForwardInput = isController && role === "guest";
  const canEnterPortal = isController && role === "host" && isLive && !portalActive;

  useEffect(() => {
    if (!room.is_live) {
      setPortalActive(false);
      setPortalPos(null);
      return;
    }
    const onPortalState = (state: { active: boolean }) => {
      setPortalActive(state.active);
      if (!state.active) setPortalPos(null);
    };
    const onPortalCursor = (pos: { nx: number; ny: number }) => setPortalPos(pos);
    socket.on("portal:state", onPortalState);
    socket.on("portal:cursor", onPortalCursor);
    return () => {
      socket.off("portal:state", onPortalState);
      socket.off("portal:cursor", onPortalCursor);
      setPortalActive(false);
      setPortalPos(null);
    };
  }, [room.is_live]);

  const teardown = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    if (resourceUrlRef.current) {
      const url = resourceUrlRef.current;
      resourceUrlRef.current = null;
      void fetch(url, { method: "DELETE" }).catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    if (!room.is_live) return;
    const video = videoRef.current;
    if (!video) return;
    const syncBox = () => setVideoBox(computeVideoBox(video));
    syncBox();
    const ro = new ResizeObserver(syncBox);
    ro.observe(video);
    video.addEventListener("loadedmetadata", syncBox);
    return () => {
      ro.disconnect();
      video.removeEventListener("loadedmetadata", syncBox);
    };
  }, [room.is_live]);

  useEffect(() => {
    if (prevFpsRef.current === fps) return;
    prevFpsRef.current = fps;
    if (!room.is_live) return;
    const timer = window.setTimeout(() => setAttempt((prev) => prev + 1), 600);
    return () => window.clearTimeout(timer);
  }, [fps, room.is_live]);

  useEffect(() => {
    if (!isLive) {
      teardown();
      return;
    }

    let cancelled = false;
    teardown();
    setStatus("connecting");

    const scheduleRetry = () => {
      if (cancelled || retryTimerRef.current !== null) return;
      setStatus("offline");
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        setAttempt((prev) => prev + 1);
      }, 2000);
    };

    const start = async () => {
      const pc = new RTCPeerConnection({ iceServers: DEFAULT_ICE_SERVERS });
      pcRef.current = pc;
      pc.addTransceiver("video", { direction: "recvonly" });
      pc.addTransceiver("audio", { direction: "recvonly" });

      pc.ontrack = (event) => {
        const receiver = event.receiver as LowLatencyReceiver;
        if ("playoutDelayHint" in receiver) receiver.playoutDelayHint = 0;
        if ("jitterBufferTarget" in receiver) receiver.jitterBufferTarget = 0;

        const video = videoRef.current;
        if (!video) return;
        const stream = event.streams[0];
        if (stream && video.srcObject !== stream) {
          video.srcObject = stream;
        }
      };

      pc.onconnectionstatechange = () => {
        if (cancelled) return;
        if (pc.connectionState === "connected") {
          setStatus("live");
        } else if (
          pc.connectionState === "failed" ||
          pc.connectionState === "disconnected" ||
          pc.connectionState === "closed"
        ) {
          scheduleRetry();
        }
      };

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await waitForIceGathering(pc);
        if (cancelled || !pc.localDescription) return;

        const res = await fetch(whepUrl, {
          method: "POST",
          headers: { "Content-Type": "application/sdp" },
          body: pc.localDescription.sdp,
        });
        if (!res.ok) throw new Error(`WHEP failed: ${res.status}`);

        const location = res.headers.get("Location");
        if (location) {
          resourceUrlRef.current = new URL(location, whepUrl).toString();
        }

        const extraIceServers = parseIceServersFromLinkHeader(res.headers.get("Link"));
        if (extraIceServers.length > 0) {
          try {
            pc.setConfiguration({ iceServers: [...DEFAULT_ICE_SERVERS, ...extraIceServers] });
          } catch {
            // Ignore invalid ice-server Link headers
          }
        }

        const answerSdp = await res.text();
        if (cancelled) return;
        await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
      } catch {
        scheduleRetry();
      }
    };

    void start();

    return () => {
      cancelled = true;
      teardown();
    };
  }, [attempt, reconnectSignal, roomId, isLive, teardown, whepUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = role === "host" ? true : muted;
    video.volume = volume;
  }, [muted, volume, role, isLive]);

  const handlePointerMove = (e: React.PointerEvent<HTMLVideoElement>) => {
    if (!canForwardInput || !videoRef.current) return;
    const now = performance.now();
    if (now - lastMoveRef.current < 25) return;
    lastMoveRef.current = now;
    const point = getNormalizedPoint(videoRef.current, e.clientX, e.clientY);
    if (point) socket.emit("input:move", point);
  };

  const handlePointerButton = (
    e: React.PointerEvent<HTMLVideoElement>,
    action: "down" | "up",
  ) => {
    if (!canForwardInput) return;
    if (action === "down") containerRef.current?.focus();
    const button = e.button === 2 ? "right" : "left";
    socket.emit("input:click", { button, action });
  };

  const handleWheel = (e: React.WheelEvent<HTMLVideoElement>) => {
    if (!canForwardInput) return;
    socket.emit("input:scroll", { deltaY: -Math.sign(e.deltaY) * 120 });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!canForwardInput) return;
    const vk = KEY_TO_VK[e.key] ?? KEY_TO_VK[e.key.toLowerCase()];
    if (!vk) return;
    e.preventDefault();
    socket.emit("input:key", { vk });
  };

  const handleVideoClick = (e: React.MouseEvent<HTMLVideoElement>) => {
    if (!canEnterPortal || !videoRef.current) return;
    const video = videoRef.current;
    const rect = video.getBoundingClientRect();
    const point = getNormalizedPoint(video, e.clientX, e.clientY);
    if (!point) return;
    const dpr = window.devicePixelRatio || 1;
    socket.emit("portal:enter", {
      nx: point.nx,
      ny: point.ny,
      stageW: rect.width * dpr,
      stageH: rect.height * dpr,
    });
  };

  const handleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    void el.requestFullscreen();
  };

  const statusLabel =
    status === "connecting" ? "Connecting stream..." : "Stream offline — retrying";

  if (!room.is_live) {
    return (
      <div className="flex aspect-video w-full shrink-0 flex-col items-center justify-center gap-3 bg-surface px-4 text-center md:aspect-auto md:min-h-0 md:flex-1">
        <p className="text-sm text-muted">
          {role === "host"
            ? "Stream is offline"
            : "Waiting for host to start the stream"}
        </p>
        {role === "host" && (
          <button
            type="button"
            onClick={() => onToggleLive(true)}
            className="rounded bg-accent px-4 py-1.5 text-xs font-medium text-bg transition-opacity hover:opacity-90"
          >
            Start Stream
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="relative aspect-video w-full shrink-0 overflow-hidden bg-black outline-none md:aspect-auto md:h-full md:min-h-0 md:flex-1"
    >
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        onClick={handleVideoClick}
        onPointerMove={handlePointerMove}
        onPointerDown={(e) => handlePointerButton(e, "down")}
        onPointerUp={(e) => handlePointerButton(e, "up")}
        onContextMenu={(e) => e.preventDefault()}
        onWheel={handleWheel}
        className={`h-full w-full object-contain ${isController ? "cursor-crosshair" : "cursor-default"}`}
      />

      {portalActive && (
        <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full border border-border/80 bg-black/75 px-3 py-1 text-[11px] font-medium text-ink">
          Controlling Display 2 · Press F2 to exit
        </div>
      )}

      {portalActive && portalPos && videoBox.width > 0 && (
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 20 20"
          overflow="visible"
          style={{
            transform: `translate3d(${videoBox.left + portalPos.nx * videoBox.width}px, ${videoBox.top + portalPos.ny * videoBox.height}px, 0)`,
          }}
          className="pointer-events-none absolute top-0 left-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
        >
          <path
            d="M0 0 L0 15 L4.2 11.2 L7.1 17.2 L9.3 16.1 L6.4 10.2 L12 10.2 Z"
            fill="#f2f1ec"
            stroke="#111110"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      )}

      {isController && videoBox.width > 0 && (
        <div
          style={{
            left: videoBox.left,
            top: videoBox.top,
            width: videoBox.width,
            height: videoBox.height,
          }}
          className="pointer-events-none absolute md:hidden"
        >
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 20 20"
            overflow="visible"
            style={{
              left: `${virtualCursor.nx * 100}%`,
              top: `${virtualCursor.ny * 100}%`,
            }}
            className="absolute drop-shadow-[0_1px_2px_rgba(0,0,0,0.75)]"
          >
            <path
              d="M0 0 L0 15 L4.2 11.2 L7.1 17.2 L9.3 16.1 L6.4 10.2 L12 10.2 Z"
              fill="#f2f1ec"
              stroke="#111110"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      )}

      {status !== "live" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/80 text-sm text-muted">
          {statusLabel}
        </div>
      )}

      <div
        onClick={(e) => e.stopPropagation()}
        className="absolute right-2 bottom-2 flex items-center gap-1.5 rounded border border-border/80 bg-black/60 p-1 text-xs md:right-3 md:bottom-3 md:gap-2 md:px-2"
      >
        {role === "host" && (
          <button
            type="button"
            onClick={() => onToggleLive(false)}
            className="rounded border border-border/80 bg-bg/80 px-2 py-1 text-[11px] text-ink transition-colors hover:border-accent"
          >
            Stop Stream
          </button>
        )}
        {role !== "host" && (
          <>
            <button
              type="button"
              onClick={() => setMuted((prev) => !prev)}
              className="p-1 text-ink hover:text-accent"
              aria-label={muted ? "Unmute" : "Mute"}
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>

            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => {
                const next = Number(e.target.value);
                setVolume(next);
                if (next > 0 && muted) setMuted(false);
              }}
              className="hidden w-20 accent-accent md:block"
              aria-label="Volume"
            />
          </>
        )}

        <button
          type="button"
          onClick={handleFullscreen}
          className="p-1 text-ink hover:text-accent"
          aria-label="Toggle fullscreen"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
