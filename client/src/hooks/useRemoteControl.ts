import { useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import {
  attachExtensionControl,
  detachExtensionControl,
  dispatchExtensionInput,
  onExtensionEvent,
  pingExtension,
  type RemoteInputEvent,
} from "../lib/extensionBridge";

export interface PublicControlState {
  roomId: string;
  hostReady: boolean;
  controllerSocketId: string | null;
  controllerName: string | null;
  pendingRequestSocketId: string | null;
  pendingRequestName: string | null;
}

export interface UseRemoteControlParams {
  socket: Socket;
  roomId: string | null;
  stream: MediaStream | null;
  isLive: boolean;
  isLocalHost: boolean;
  captureMode: "display" | "tab" | null;
  viewerName: string;
  startTabCaptureStream: (streamId: string) => Promise<void>;
  stopStream: () => void;
}

export interface InitialHostClick {
  nx: number;
  ny: number;
  button: "left" | "middle" | "right";
  clickCount: 1 | 2;
}

export interface UseRemoteControlResult {
  controlState: PublicControlState;
  controlError: string | null;
  extensionInstalled: boolean;
  isController: boolean;
  hostSelfControl: boolean;
  canControlVideo: boolean;
  canClickToControlHost: boolean;
  isPendingSelf: boolean;
  hasPendingRequest: boolean;
  requestControl: () => void;
  respondControl: (accept: boolean) => void;
  revokeControl: () => void;
  enableHostSelfControl: (initialClick?: InitialHostClick) => Promise<boolean>;
  disableHostSelfControl: () => void;
  sendInput: (input: RemoteInputEvent) => void;
}

function createIdleControlState(roomId: string | null): PublicControlState {
  return {
    roomId: roomId ?? "",
    hostReady: false,
    controllerSocketId: null,
    controllerName: null,
    pendingRequestSocketId: null,
    pendingRequestName: null,
  };
}

function extractStreamId(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const streamId = (payload as { streamId?: unknown }).streamId;
  return typeof streamId === "string" && streamId ? streamId : null;
}

const MOVE_THROTTLE_MS = 33;

function getStreamAspect(media: MediaStream | null): number {
  const settings = media?.getVideoTracks()[0]?.getSettings();
  if (
    settings &&
    typeof settings.width === "number" &&
    typeof settings.height === "number" &&
    settings.width > 0 &&
    settings.height > 0
  ) {
    return settings.width / settings.height;
  }
  return 16 / 9;
}

function isRemoteInput(value: unknown): value is RemoteInputEvent {
  return typeof value === "object" && value !== null && "kind" in value;
}

export function useRemoteControl({
  socket,
  roomId,
  stream,
  isLive,
  isLocalHost,
  captureMode,
  viewerName,
  startTabCaptureStream,
  stopStream,
}: UseRemoteControlParams): UseRemoteControlResult {
  const [controlState, setControlState] = useState<PublicControlState>(() =>
    createIdleControlState(roomId),
  );
  const [controlError, setControlError] = useState<string | null>(null);
  const [extensionInstalled, setExtensionInstalled] = useState(false);
  const [hostSelfControl, setHostSelfControl] = useState(false);

  const pendingMoveRef = useRef<RemoteInputEvent | null>(null);
  const moveTimerRef = useRef<number | null>(null);
  const lastMoveAtRef = useRef(0);
  const wasHostReadyRef = useRef(false);
  const lastControllerRef = useRef<string | null>(null);
  const hostAttachInFlightRef = useRef(false);
  const latestRef = useRef({
    roomId,
    stream,
    isLocalHost,
    captureMode,
    hostSelfControl,
    controllerSocketId: controlState.controllerSocketId,
    startTabCaptureStream,
    stopStream,
  });

  latestRef.current = {
    roomId,
    stream,
    isLocalHost,
    captureMode,
    hostSelfControl,
    controllerSocketId: controlState.controllerSocketId,
    startTabCaptureStream,
    stopStream,
  };

  const cancelPendingMove = useCallback(() => {
    if (moveTimerRef.current !== null) {
      window.clearTimeout(moveTimerRef.current);
      moveTimerRef.current = null;
    }
    pendingMoveRef.current = null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    void pingExtension().then(({ installed }) => {
      if (!cancelled) setExtensionInstalled(installed);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return onExtensionEvent((event, payload) => {
      const ctx = latestRef.current;
      if (event === "TAB_CAPTURE_READY") {
        const streamId = extractStreamId(payload);
        if (ctx.roomId && streamId) void ctx.startTabCaptureStream(streamId);
        return;
      }
      if (event === "CONTROL_DETACHED") {
        if (!ctx.isLocalHost) return;
        setHostSelfControl(false);
        socket.emit("control:revoke", { roomId: ctx.roomId });
        if (ctx.controllerSocketId || ctx.hostSelfControl) {
          setControlError("Control detached from tab.");
        }
        return;
      }
      if (event === "SESSION_ENDED") {
        setHostSelfControl(false);
        if (ctx.isLocalHost && ctx.captureMode === "tab") ctx.stopStream();
      }
    });
  }, [socket]);

  useEffect(() => {
    setControlState(createIdleControlState(roomId));
    setControlError(null);
    if (!roomId) return;

    const requestState = () => {
      setControlState(createIdleControlState(roomId));
      socket.emit("control:request-state", { roomId });
    };
    const onState = (next: PublicControlState) => {
      if (!next || next.roomId !== roomId) return;
      setControlState(next);
    };
    const onInput = (payload?: { input?: unknown }) => {
      const ctx = latestRef.current;
      if (!ctx.isLocalHost || ctx.captureMode !== "tab") return;
      if (isRemoteInput(payload?.input)) dispatchExtensionInput(payload.input);
    };

    socket.on("control:state", onState);
    socket.on("control:input", onInput);
    socket.on("connect", requestState);
    if (socket.connected) socket.emit("control:request-state", { roomId });

    return () => {
      socket.off("control:state", onState);
      socket.off("control:input", onInput);
      socket.off("connect", requestState);
    };
  }, [roomId, socket]);

  const hostControlReady = isLocalHost && isLive && captureMode === "tab";

  useEffect(() => {
    if (hostControlReady) {
      wasHostReadyRef.current = true;
      setControlError(null);
      if (socket.connected && roomId) {
        socket.emit("control:host-ready", { roomId, ready: true });
      }
      return;
    }
    if (wasHostReadyRef.current && isLocalHost) {
      wasHostReadyRef.current = false;
      setHostSelfControl(false);
      if (socket.connected && roomId) {
        socket.emit("control:host-ready", { roomId, ready: false });
      }
      void detachExtensionControl();
    } else if (!hostControlReady) {
      setHostSelfControl(false);
    }
  }, [hostControlReady, isLocalHost, roomId, socket]);

  useEffect(() => {
    return () => {
      if (wasHostReadyRef.current) {
        wasHostReadyRef.current = false;
        if (socket.connected && latestRef.current.roomId) {
          socket.emit("control:host-ready", { roomId: latestRef.current.roomId, ready: false });
        }
        void detachExtensionControl();
      }
    };
  }, [socket]);

  useEffect(() => {
    if (!isLocalHost || captureMode !== "tab") {
      lastControllerRef.current = null;
      return;
    }
    const nextController = controlState.controllerSocketId;
    if (nextController === lastControllerRef.current) return;
    lastControllerRef.current = nextController;

    if (!nextController) {
      if (!latestRef.current.hostSelfControl) void detachExtensionControl();
      return;
    }

    setHostSelfControl(false);
    let cancelled = false;
    void attachExtensionControl(getStreamAspect(latestRef.current.stream)).then((res) => {
      if (cancelled || res.ok) return;
      socket.emit("control:revoke", { roomId });
      setControlError(res.error ?? "Could not attach debugger to this tab.");
    });
    return () => {
      cancelled = true;
    };
  }, [captureMode, controlState.controllerSocketId, isLocalHost, roomId, socket]);

  const isController = Boolean(socket.id && controlState.controllerSocketId === socket.id);
  const canControlVideo = isController || (isLocalHost && hostSelfControl && captureMode === "tab");
  const canClickToControlHost =
    isLocalHost &&
    isLive &&
    captureMode === "tab" &&
    !controlState.controllerSocketId &&
    !hostSelfControl;
  const isPendingSelf = Boolean(socket.id && controlState.pendingRequestSocketId === socket.id);
  const hasPendingRequest = isLocalHost && controlState.pendingRequestSocketId !== null;

  useEffect(() => {
    if (!canControlVideo) cancelPendingMove();
    return cancelPendingMove;
  }, [cancelPendingMove, canControlVideo]);

  const requestControl = useCallback(() => {
    if (!roomId || isLocalHost) return;
    socket.emit("control:request", { roomId, name: viewerName });
  }, [isLocalHost, roomId, socket, viewerName]);

  const respondControl = useCallback(
    (accept: boolean) => {
      if (!roomId || !isLocalHost) return;
      socket.emit("control:respond", { roomId, accept });
    },
    [isLocalHost, roomId, socket],
  );

  const revokeControl = useCallback(() => {
    if (!roomId) return;
    socket.emit("control:revoke", { roomId });
  }, [roomId, socket]);

  const enableHostSelfControl = useCallback(
    async (initialClick?: InitialHostClick): Promise<boolean> => {
      if (
        !isLocalHost ||
        !isLive ||
        captureMode !== "tab" ||
        controlState.controllerSocketId !== null
      ) {
        return false;
      }
      if (hostSelfControl) return true;
      if (hostAttachInFlightRef.current) return false;

      hostAttachInFlightRef.current = true;
      try {
        const res = await attachExtensionControl(getStreamAspect(latestRef.current.stream));
        if (!res.ok) {
          setControlError(res.error ?? "Could not attach debugger.");
          return false;
        }
        setControlError(null);
        setHostSelfControl(true);
        if (initialClick) {
          dispatchExtensionInput({ kind: "down", ...initialClick });
          dispatchExtensionInput({ kind: "up", ...initialClick });
        }
        return true;
      } finally {
        hostAttachInFlightRef.current = false;
      }
    },
    [captureMode, controlState.controllerSocketId, hostSelfControl, isLive, isLocalHost],
  );

  const disableHostSelfControl = useCallback(() => {
    setHostSelfControl(false);
    void detachExtensionControl();
  }, []);

  const sendInput = useCallback(
    (input: RemoteInputEvent) => {
      const ctx = latestRef.current;
      const isSelfMode = ctx.isLocalHost && ctx.hostSelfControl && ctx.captureMode === "tab";
      const isViewerMode = Boolean(socket.id && ctx.controllerSocketId === socket.id);
      if (!isSelfMode && !isViewerMode) return;

      const emit = (evt: RemoteInputEvent, volatile: boolean) => {
        if (isSelfMode) {
          dispatchExtensionInput(evt);
        } else if (volatile) {
          socket.volatile.emit("control:input", { roomId: ctx.roomId, input: evt });
        } else {
          socket.emit("control:input", { roomId: ctx.roomId, input: evt });
        }
      };

      const emitMove = (move: RemoteInputEvent) => {
        const cur = latestRef.current;
        const stillSelf = cur.isLocalHost && cur.hostSelfControl && cur.captureMode === "tab";
        const stillViewer = Boolean(socket.id && cur.controllerSocketId === socket.id);
        lastMoveAtRef.current = Date.now();
        if (stillSelf) dispatchExtensionInput(move);
        else if (stillViewer) {
          socket.volatile.emit("control:input", { roomId: cur.roomId, input: move });
        }
      };

      if (input.kind === "move") {
        pendingMoveRef.current = input;
        if (moveTimerRef.current !== null) return;
        const wait = MOVE_THROTTLE_MS - (Date.now() - lastMoveAtRef.current);
        if (wait <= 0) {
          pendingMoveRef.current = null;
          emitMove(input);
          return;
        }
        moveTimerRef.current = window.setTimeout(() => {
          moveTimerRef.current = null;
          const move = pendingMoveRef.current;
          pendingMoveRef.current = null;
          if (move) emitMove(move);
        }, wait);
        return;
      }

      if (moveTimerRef.current !== null) {
        window.clearTimeout(moveTimerRef.current);
        moveTimerRef.current = null;
      }
      const stashed = pendingMoveRef.current;
      pendingMoveRef.current = null;
      if (stashed) emit(stashed, true);
      emit(input, false);
    },
    [socket],
  );

  return {
    controlState,
    controlError,
    extensionInstalled,
    isController,
    hostSelfControl,
    canControlVideo,
    canClickToControlHost,
    isPendingSelf,
    hasPendingRequest,
    requestControl,
    respondControl,
    revokeControl,
    enableHostSelfControl,
    disableHostSelfControl,
    sendInput,
  };
}
