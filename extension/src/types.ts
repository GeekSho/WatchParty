export type MouseButton = "left" | "middle" | "right";

export type MouseInputEvent =
  | { kind: "move"; nx: number; ny: number }
  | { kind: "down" | "up"; nx: number; ny: number; button: MouseButton; clickCount?: 1 | 2 }
  | { kind: "wheel"; nx: number; ny: number; deltaX: number; deltaY: number };

export interface KeyInputEvent {
  kind: "keydown" | "keyup";
  key: string;
  code: string;
  keyCode: number;
  text?: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

export type RemoteInputEvent = MouseInputEvent | KeyInputEvent | { kind: "text"; text: string };
export type StreamFps = 30 | 60;

export interface HostContext {
  roomId: string;
  serverUrl: string;
  accessToken: string;
}

export interface ExtensionSessionState {
  active: boolean;
  targetTabId: number | null;
  targetTitle: string | null;
  consumerTabId: number | null;
  roomId: string | null;
  debuggerAttached: boolean;
  fps: StreamFps;
}

export type BridgeRequest =
  | { type: "PING" | "DETACH_CONTROL" | "GET_STATE" | "STOP_SESSION" | "KILL_SWITCH" }
  | { type: "SYNC_HOST_CONTEXT"; context: HostContext | null }
  | { type: "START_TAB_CAPTURE"; targetTabId: number; targetTitle?: string | null }
  | { type: "SET_STREAM_FPS"; fps: StreamFps }
  | { type: "ATTACH_CONTROL"; targetTabId?: number; streamAspect?: number }
  | { type: "DISPATCH_INPUT" | "OFFSCREEN_INPUT"; input: RemoteInputEvent }
  | { type: "OFFSCREEN_ENDED"; reason: string }
  | { type: "OFFSCREEN_CONTROL_STATE"; controllerSocketId: string | null; streamAspect?: number };

export type OffscreenRequest =
  | ({ target: "offscreen"; type: "OFFSCREEN_START"; streamId: string } & HostContext)
  | { target: "offscreen"; type: "OFFSCREEN_SET_FPS"; fps: StreamFps }
  | { target: "offscreen"; type: "OFFSCREEN_UPDATE_TOKEN"; accessToken?: string }
  | { target: "offscreen"; type: "OFFSCREEN_STOP" };

export type OffscreenResponse = { ok: true } | { ok: false; error: string };

type StateResponseType =
  | "START_TAB_CAPTURE"
  | "ATTACH_CONTROL"
  | "DETACH_CONTROL"
  | "GET_STATE"
  | "SET_STREAM_FPS";

type AckResponseType =
  | "SYNC_HOST_CONTEXT"
  | "DISPATCH_INPUT"
  | "STOP_SESSION"
  | "KILL_SWITCH"
  | "OFFSCREEN_ENDED"
  | "OFFSCREEN_INPUT"
  | "OFFSCREEN_CONTROL_STATE";

export type BridgeResponse =
  | { ok: true; type: "PING"; version: string }
  | { ok: true; type: StateResponseType; state: ExtensionSessionState }
  | { ok: true; type: AckResponseType }
  | { ok: false; error: string };
