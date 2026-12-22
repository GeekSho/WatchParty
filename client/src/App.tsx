import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { MessageSquare, MousePointer2 } from "lucide-react";
import { AuthGate } from "./components/AuthGate";
import { HomePage } from "./components/HomePage";
import { InviteFriendsModal } from "./components/InviteFriendsModal";
import { RoomChat, type SystemLogEntry } from "./components/RoomChat";
import { RoomHeader } from "./components/RoomHeader";
import { RoomSettingsModal } from "./components/RoomSettingsModal";
import { ServerWakeBanner } from "./components/ServerWakeBanner";
import { Trackpad } from "./components/Trackpad";
import { VideoStage } from "./components/VideoStage";
import { useRemoteControl } from "./hooks/useRemoteControl";
import { useWebRTCStream } from "./hooks/useWebRTCStream";
import { API_BASE } from "./lib/config";
import { socket } from "./lib/socket";
import { supabase } from "./lib/supabase";
import type { Profile, Room } from "./types";

const PENDING_INVITE_KEY = "flero:pending_invite";
const EMPTY_LOGS: SystemLogEntry[] = [];

function indexProfiles(rows: Profile[]): Record<string, Profile> {
  const map: Record<string, Profile> = {};
  for (const row of rows) {
    map[row.id] = row;
    if (row.email) map[row.email] = row;
  }
  return map;
}

function readInitialInviteCode(): string | null {
  const code = new URLSearchParams(window.location.search).get("invite")?.trim();
  if (code) {
    sessionStorage.setItem(PENDING_INVITE_KEY, code);
    return code;
  }
  return sessionStorage.getItem(PENDING_INVITE_KEY)?.trim() || null;
}

function extractJoinedRoomId(data: unknown): string | null {
  if (typeof data === "string" && data.trim()) return data.trim();
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  const record = row as Record<string, unknown>;
  if (typeof record.id === "string" && record.id) return record.id;
  if (typeof record.room_id === "string" && record.room_id) return record.room_id;
  return null;
}

function syncRoomUrl(roomId: string | null): void {
  const next = roomId
    ? `${window.location.pathname}?room=${encodeURIComponent(roomId)}`
    : window.location.pathname;
  if (`${window.location.pathname}${window.location.search}` !== next) {
    window.history.replaceState(null, "", next);
  }
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [activeRoom, setActiveRoom] = useState<Room | null>(null);
  const [pendingRoomId, setPendingRoomId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("room"),
  );
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(readInitialInviteCode);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const [connected, setConnected] = useState(socket.connected);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [roomSettingsOpen, setRoomSettingsOpen] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<"chat" | "trackpad">("chat");
  const [virtualCursor, setVirtualCursor] = useState({ nx: 0.5, ny: 0.5 });
  const [activeCount, setActiveCount] = useState(1);
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});
  const typingTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthLoading(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession((prev) => {
        if (
          nextSession?.user.id === prev?.user.id &&
          nextSession?.access_token === prev?.access_token
        ) {
          return prev;
        }
        return nextSession;
      });
      if (!nextSession) {
        setActiveRoom(null);
        setPendingRoomId(null);
        setInviteModalOpen(false);
        setRoomSettingsOpen(false);
        if (!sessionStorage.getItem(PENDING_INVITE_KEY)) syncRoomUrl(null);
      }
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id ?? null;
  const accessToken = session?.access_token ?? null;

  useEffect(() => {
    if (!accessToken) {
      socket.auth = {};
      socket.disconnect();
      return;
    }
    socket.auth = { token: accessToken };
    if (!socket.connected) socket.connect();
  }, [accessToken]);

  useEffect(() => {
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    setConnected(socket.connected);
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
    };
  }, []);

  useEffect(() => {
    if (!userId) {
      setProfiles({});
      return;
    }
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from("profiles")
        .select("id,email,username,avatar_url");
      if (!cancelled && data) setProfiles(indexProfiles(data as Profile[]));
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => {
    if (!userId || !pendingInviteCode) return;
    let cancelled = false;

    void (async () => {
      setInviteError(null);
      const { data, error: rpcError } = await supabase.rpc("join_room_by_code", {
        p_code: pendingInviteCode,
      });

      sessionStorage.removeItem(PENDING_INVITE_KEY);
      if (cancelled) return;

      if (rpcError) {
        syncRoomUrl(null);
        setInviteError(rpcError.message || "Invalid or expired invite link.");
        setPendingInviteCode(null);
        return;
      }

      const joinedId = extractJoinedRoomId(data);
      const roomQuery = joinedId
        ? supabase.from("rooms").select("*").eq("id", joinedId).single()
        : supabase.from("rooms").select("*").eq("invite_code", pendingInviteCode).single();

      const { data: roomData, error: roomError } = await roomQuery;
      if (cancelled) return;

      if (!roomError && roomData) {
        const joinedRoom = roomData as Room;
        setActiveRoom(joinedRoom);
        setPendingRoomId(null);
        syncRoomUrl(joinedRoom.id);
      } else {
        syncRoomUrl(null);
        setInviteError(roomError?.message || "Joined room could not be loaded.");
      }
      setPendingInviteCode(null);
    })();

    return () => {
      cancelled = true;
    };
  }, [userId, pendingInviteCode]);

  useEffect(() => {
    if (!userId || !pendingRoomId || pendingInviteCode) return;
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase
        .from("rooms")
        .select("*")
        .eq("id", pendingRoomId)
        .single();
      if (cancelled) return;
      if (!error && data) {
        setActiveRoom(data as Room);
      } else {
        syncRoomUrl(null);
      }
      setPendingRoomId(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, pendingRoomId, pendingInviteCode]);

  const activeRoomId = activeRoom?.id ?? null;
  const {
    stream,
    isLive,
    isStarting,
    isLocalHost,
    captureMode,
    fps,
    error: streamError,
    startStream,
    startTabCaptureStream,
    setFps,
    stopStream,
  } = useWebRTCStream(socket, activeRoomId, session?.user.id ?? null, session?.access_token ?? null, API_BASE);

  const viewerName = session
    ? profiles[session.user.id]?.username?.trim() || (session.user.email ?? "Viewer").split("@")[0]
    : "Viewer";

  const {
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
  } = useRemoteControl({
    socket,
    roomId: activeRoomId,
    accessToken: session?.access_token ?? null,
    serverUrl: API_BASE,
    stream,
    isLive,
    isLocalHost,
    captureMode,
    viewerName,
    startTabCaptureStream,
    stopStream,
  });

  const clearTypingTimers = useCallback(() => {
    for (const timer of typingTimersRef.current.values()) window.clearTimeout(timer);
    typingTimersRef.current.clear();
  }, []);

  const resetRoomRealtime = useCallback(() => {
    clearTypingTimers();
    setTypingUsers({});
    setActiveCount(1);
  }, [clearTypingTimers]);

  useEffect(() => {
    if (!activeRoomId) {
      clearTypingTimers();
      return;
    }

    const timers = typingTimersRef.current;

    const clearAllTyping = () => {
      clearTypingTimers();
      setTypingUsers({});
    };

    const clearTypingUser = (uid: string) => {
      const timer = timers.get(uid);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timers.delete(uid);
      }
      setTypingUsers((prev) => {
        if (!(uid in prev)) return prev;
        const next = { ...prev };
        delete next[uid];
        return next;
      });
    };

    const joinRoom = () => {
      socket.emit("room:join", { roomId: activeRoomId });
      socket.emit("webrtc:request-state", { roomId: activeRoomId });
    };
    const onRoomDisconnect = () => {
      clearAllTyping();
      setActiveCount(1);
    };
    const onPresence = (payload: { roomId?: unknown; count?: unknown }) => {
      if (payload?.roomId === activeRoomId && typeof payload.count === "number") {
        setActiveCount(Math.max(1, payload.count));
      }
    };
    const onTypingStart = (payload: { roomId?: unknown; userId?: unknown; name?: unknown }) => {
      if (
        payload?.roomId !== activeRoomId ||
        typeof payload.userId !== "string" ||
        !payload.userId ||
        payload.userId === userId ||
        typeof payload.name !== "string" ||
        !payload.name.trim()
      ) {
        return;
      }
      const uid = payload.userId;
      const existing = timers.get(uid);
      if (existing !== undefined) window.clearTimeout(existing);
      timers.set(uid, window.setTimeout(() => clearTypingUser(uid), 4000));
      const label = payload.name.trim();
      setTypingUsers((prev) => (prev[uid] === label ? prev : { ...prev, [uid]: label }));
    };
    const onTypingStop = (payload: { roomId?: unknown; userId?: unknown }) => {
      if (payload?.roomId !== activeRoomId || typeof payload.userId !== "string") return;
      clearTypingUser(payload.userId);
    };

    socket.on("connect", joinRoom);
    socket.on("disconnect", onRoomDisconnect);
    socket.on("room:presence", onPresence);
    socket.on("typing:start", onTypingStart);
    socket.on("typing:stop", onTypingStop);

    if (socket.connected) joinRoom();

    return () => {
      socket.off("connect", joinRoom);
      socket.off("disconnect", onRoomDisconnect);
      socket.off("room:presence", onPresence);
      socket.off("typing:start", onTypingStart);
      socket.off("typing:stop", onTypingStop);
      if (socket.connected) socket.emit("room:leave", { roomId: activeRoomId });
      clearAllTyping();
    };
  }, [activeRoomId, userId, clearTypingTimers]);

  const typingNames = useMemo(() => Object.values(typingUsers), [typingUsers]);

  useEffect(() => {
    if (!isLocalHost || !isLive || captureMode !== "tab") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "F2") return;
      if (hostSelfControl) {
        e.preventDefault();
        disableHostSelfControl();
      } else if (controlState.controllerSocketId) {
        e.preventDefault();
        revokeControl();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    isLocalHost,
    isLive,
    captureMode,
    hostSelfControl,
    controlState.controllerSocketId,
    disableHostSelfControl,
    revokeControl,
  ]);

  useEffect(() => {
    if (!activeRoomId || !isLive) return;
    const heartbeat = window.setInterval(() => {
      void supabase
        .from("rooms")
        .update({ last_active_at: new Date().toISOString() })
        .eq("id", activeRoomId);
    }, 60_000);
    return () => window.clearInterval(heartbeat);
  }, [activeRoomId, isLive]);

  useEffect(() => {
    if (!activeRoomId) return;

    const channel = supabase
      .channel(`room-${activeRoomId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "rooms",
          filter: `id=eq.${activeRoomId}`,
        },
        (payload) => {
          const next = payload.new as Room;
          setActiveRoom((prev) =>
            prev &&
            prev.id === next.id &&
            prev.name === next.name &&
            prev.invite_code === next.invite_code &&
            prev.is_live === next.is_live &&
            prev.cover_url === next.cover_url &&
            prev.created_by === next.created_by &&
            prev.session_started_at === next.session_started_at
              ? prev
              : next,
          );
        },
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "rooms",
          filter: `id=eq.${activeRoomId}`,
        },
        () => {
          resetRoomRealtime();
          setActiveRoom(null);
          setInviteModalOpen(false);
          setRoomSettingsOpen(false);
          syncRoomUrl(null);
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [activeRoomId, resetRoomRealtime]);

  const handleSelectRoom = (room: Room) => {
    resetRoomRealtime();
    setInviteError(null);
    setPendingRoomId(null);
    setActiveRoom(room);
    syncRoomUrl(room.id);
  };

  const handleBack = () => {
    resetRoomRealtime();
    setPendingRoomId(null);
    setInviteModalOpen(false);
    setRoomSettingsOpen(false);
    setActiveRoom(null);
    syncRoomUrl(null);
  };

  const handleProfileSaved = (saved: Profile) => {
    setProfiles((prev) => ({
      ...prev,
      [saved.id]: saved,
      ...(saved.email ? { [saved.email]: saved } : {}),
    }));
  };

  if (authLoading || (session && (pendingRoomId !== null || pendingInviteCode !== null))) {
    return (
      <div className="flex h-dvh items-center justify-center bg-bg-base text-xs text-text-muted">
        Loading...
      </div>
    );
  }

  if (!session) return <AuthGate />;

  const currentProfile = profiles[session.user.id] ?? null;

  if (!activeRoom) {
    return (
      <>
        <ServerWakeBanner isConnected={connected} isAuthenticated={Boolean(session)} />
        <HomePage
          userId={session.user.id}
          userEmail={session.user.email ?? ""}
          profile={currentProfile}
          inviteError={inviteError}
          onProfileSaved={handleProfileSaved}
          onSelectRoom={handleSelectRoom}
        />
      </>
    );
  }

  const isRoomOwner = activeRoom.created_by === session.user.id;

  return (
    <div className="h-dvh w-full overflow-hidden flex flex-col bg-bg-base text-text-primary">
      <ServerWakeBanner isConnected={connected} isAuthenticated={Boolean(session)} />
      <RoomHeader
        roomName={activeRoom.name}
        isLive={isLive}
        connected={connected}
        canManageRoom={isRoomOwner}
        isLocalHost={isLocalHost}
        captureMode={captureMode}
        fps={fps}
        controlState={controlState}
        isController={isController}
        hostSelfControl={hostSelfControl}
        isPendingSelf={isPendingSelf}
        hasPendingRequest={hasPendingRequest}
        onSetFps={(next) => void setFps(next)}
        onRequestControl={requestControl}
        onRespondControl={respondControl}
        onRevokeControl={revokeControl}
        onDisableHostControl={disableHostSelfControl}
        onBack={handleBack}
        onSignOut={() => void supabase.auth.signOut()}
        onReconnectStream={() => {
          if (!activeRoomId || isLocalHost) return;
          socket.emit(isLive ? "webrtc:viewer-ready" : "webrtc:request-state", {
            roomId: activeRoomId,
          });
        }}
        onOpenRoomSettings={() => setRoomSettingsOpen(true)}
      />

      <main className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_380px] overflow-hidden">
        <VideoStage
          stream={stream}
          isLive={isLive}
          isStarting={isStarting}
          isLocalHost={isLocalHost}
          isController={canControlVideo}
          canClickToControlHost={canClickToControlHost}
          onEnableHostControl={enableHostSelfControl}
          sendInput={sendInput}
          extensionInstalled={extensionInstalled}
          captureMode={captureMode}
          virtualCursor={virtualCursor}
          showVirtualCursor={isController && !isLocalHost && mobileTab === "trackpad"}
          error={streamError ?? controlError}
          startStream={() => void startStream()}
          stopStream={stopStream}
        />

        <div className="grid shrink-0 grid-cols-2 border-y border-border-hairline bg-[#111110] lg:hidden">
          <button
            type="button"
            onClick={() => setMobileTab("chat")}
            className={`flex h-10 items-center justify-center gap-2 border-t-2 text-xs font-medium transition-colors ${
              mobileTab === "chat"
                ? "border-[#FF4F1F] bg-[#0A0A0B] text-text-primary"
                : "border-transparent text-text-secondary hover:text-text-primary"
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Chat
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("trackpad")}
            className={`flex h-10 items-center justify-center gap-2 border-t-2 border-l border-l-border-hairline text-xs font-medium transition-colors ${
              mobileTab === "trackpad"
                ? "border-t-[#FF4F1F] bg-[#0A0A0B] text-text-primary"
                : "border-t-transparent text-text-secondary hover:text-text-primary"
            }`}
          >
            <MousePointer2 className="h-3.5 w-3.5" />
            Trackpad
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className={`${mobileTab === "chat" ? "flex" : "hidden"} min-h-0 flex-1 flex-col lg:flex`}>
            <RoomChat
              roomId={activeRoom.id}
              senderEmail={session.user.email ?? "user"}
              role={isRoomOwner ? "host" : "guest"}
              profiles={profiles}
              activeCount={activeCount}
              typingNames={typingNames}
              systemLogs={EMPTY_LOGS}
              onOpenInvite={() => setInviteModalOpen(true)}
            />
          </div>

          {mobileTab === "trackpad" && (
            <Trackpad
              isController={isController}
              cursor={virtualCursor}
              onCursorChange={setVirtualCursor}
              sendInput={sendInput}
            />
          )}
        </div>
      </main>

      {roomSettingsOpen && (
        <RoomSettingsModal
          room={activeRoom}
          canEditCover={isRoomOwner}
          onUpdated={setActiveRoom}
          onClose={() => setRoomSettingsOpen(false)}
        />
      )}

      {inviteModalOpen && (
        <InviteFriendsModal
          roomName={activeRoom.name}
          inviteCode={activeRoom.invite_code}
          onClose={() => setInviteModalOpen(false)}
        />
      )}
    </div>
  );
}
