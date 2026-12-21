export type MouseButton = "left" | "middle" | "right";

export type MouseInputEvent =
  | { kind: "move"; nx: number; ny: number }
  | {
      kind: "down" | "up";
      nx: number;
      ny: number;
      button: MouseButton;
      clickCount?: 1 | 2;
    }
  | {
      kind: "wheel";
      nx: number;
      ny: number;
      deltaX: number;
      deltaY: number;
    };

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

export interface TextInputEvent {
  kind: "text";
  text: string;
}

export type RemoteInputEvent = MouseInputEvent | KeyInputEvent | TextInputEvent;

export interface ExtensionSessionState {
  active: boolean;
  targetTabId: number | null;
  targetTitle: string | null;
  consumerTabId: number | null;
  debuggerAttached: boolean;
}

export type BridgeRequest =
  | { type: "PING" }
  | { type: "START_TAB_CAPTURE"; targetTabId: number; targetTitle?: string | null }
  | { type: "ATTACH_CONTROL"; targetTabId?: number; streamAspect?: number }
  | { type: "DETACH_CONTROL" }
  | { type: "DISPATCH_INPUT"; input: RemoteInputEvent }
  | { type: "GET_STATE" }
  | { type: "KILL_SWITCH" };

export type BridgeResponse =
  | { ok: true; type: "PING"; version: string }
  | { ok: true; type: "START_TAB_CAPTURE" | "ATTACH_CONTROL" | "DETACH_CONTROL" | "GET_STATE"; state: ExtensionSessionState }
  | { ok: true; type: "DISPATCH_INPUT" | "KILL_SWITCH" }
  | { ok: false; error: string };
