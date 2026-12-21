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
  isLive: boolean;
  isLocalHost: boolean;
  captureMode: "display" | "tab" | null;
  viewerName: string;
  startTabCaptureStream: (streamId: string) => Promise<void>;
  stopStream: () => void;
}

export interface UseRemoteControlResult {
  controlState: PublicControlState;
  controlError: string | null;
  extensionInstalled: boolean;
  isController: boolean;
  isPendingSelf: boolean;
  hasPendingRequest: boolean;
  requestControl: () => void;
  respondControl: (accept: boolean) => void;
  revokeControl: () => void;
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

function isRemoteInput(value: unknown): value is RemoteInputEvent {
  return typeof value === "object" && value !== null && "kind" in value;
}

export function useRemoteControl({
  socket,
  roomId,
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

  const pendingMoveRef = useRef<RemoteInputEvent | null>(null);
  const rafRef = useRef<number | null>(null);
  const wasHostReadyRef = useRef(false);
  const lastControllerRef = useRef<string | null>(null);
  const latestRef = useRef({
    roomId,
    isLocalHost,
    captureMode,
    controllerSocketId: controlState.controllerSocketId,
    startTabCaptureStream,
    stopStream,
  });

  latestRef.current = {
    roomId,
    isLocalHost,
    captureMode,
    controllerSocketId: controlState.controllerSocketId,
    startTabCaptureStream,
    stopStream,
  };

  const cancelPendingMove = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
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
        socket.emit("control:revoke", { roomId: ctx.roomId });
        if (ctx.controllerSocketId) setControlError("Control detached from tab.");
        return;
      }
      if (event === "SESSION_ENDED" && ctx.isLocalHost && ctx.captureMode === "tab") {
        ctx.stopStream();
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
      if (socket.connected && roomId) {
        socket.emit("control:host-ready", { roomId, ready: false });
      }
      void detachExtensionControl();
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
      void detachExtensionControl();
      return;
    }

    let cancelled = false;
    void attachExtensionControl().then((attached) => {
      if (cancelled || attached) return;
      socket.emit("control:revoke", { roomId });
      setControlError("Could not attach debugger to this tab.");
    });
    return () => {
      cancelled = true;
    };
  }, [captureMode, controlState.controllerSocketId, isLocalHost, roomId, socket]);

  const isController = Boolean(socket.id && controlState.controllerSocketId === socket.id);
  const isPendingSelf = Boolean(socket.id && controlState.pendingRequestSocketId === socket.id);
  const hasPendingRequest = isLocalHost && controlState.pendingRequestSocketId !== null;

  useEffect(() => {
    if (!isController) cancelPendingMove();
    return cancelPendingMove;
  }, [cancelPendingMove, isController]);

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

  const sendInput = useCallback(
    (input: RemoteInputEvent) => {
      if (!socket.id || latestRef.current.controllerSocketId !== socket.id) return;
      const targetRoomId = latestRef.current.roomId;
      if (input.kind === "move") {
        pendingMoveRef.current = input;
        if (rafRef.current !== null) return;
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = null;
          const move = pendingMoveRef.current;
          pendingMoveRef.current = null;
          if (move && socket.id && latestRef.current.controllerSocketId === socket.id) {
            socket.volatile.emit("control:input", { roomId: targetRoomId, input: move });
          }
        });
        return;
      }

      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      const stashed = pendingMoveRef.current;
      pendingMoveRef.current = null;
      if (stashed) socket.volatile.emit("control:input", { roomId: targetRoomId, input: stashed });
      socket.emit("control:input", { roomId: targetRoomId, input });
    },
    [socket],
  );

  return {
    controlState,
    controlError,
    extensionInstalled,
    isController,
    isPendingSelf,
    hasPendingRequest,
    requestControl,
    respondControl,
    revokeControl,
    sendInput,
  };
}
