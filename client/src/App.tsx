import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { Keyboard, MessageSquare } from "lucide-react";
import { AuthGate } from "./components/AuthGate";
import { HomePage } from "./components/HomePage";
import { RoomChat, type SystemLogEntry } from "./components/RoomChat";
import { RoomHeader } from "./components/RoomHeader";
import { RoomSettingsModal } from "./components/RoomSettingsModal";
import { Trackpad } from "./components/Trackpad";
import { VideoStage, type StreamStatus } from "./components/VideoStage";
import { socket } from "./lib/socket";
import { supabase } from "./lib/supabase";
import type { ControlState, FpsMode, Profile, Role, Room } from "./types";

function indexProfiles(rows: Profile[]): Record<string, Profile> {
  const map: Record<string, Profile> = {};
  for (const row of rows) {
    map[row.id] = row;
    if (row.email) map[row.email] = row;
  }
  return map;
}

type MobileTab = "chat" | "trackpad";

const INITIAL_CONTROL: ControlState = {
  hostId: null,
  controllerId: null,
  pendingRequestId: null,
};

function resolveInitialRole(email?: string): Role {
  const saved = localStorage.getItem("wp:role");
  if (saved === "host" || saved === "guest") return saved;
  return email === import.meta.env.VITE_HOST_EMAIL ? "host" : "guest";
}

function syncRoomUrl(roomId: string | null): void {
  const next = roomId
    ? `${window.location.pathname}?room=${encodeURIComponent(roomId)}`
    : window.location.pathname;
  if (`${window.location.pathname}${window.location.search}` !== next) {
    window.history.replaceState(null, "", next);
  }
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(
    () => window.matchMedia("(min-width: 1024px)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return isDesktop;
}

export default function App() {
  const isDesktop = useIsDesktop();
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [activeRoom, setActiveRoom] = useState<Room | null>(null);
  const [pendingRoomId, setPendingRoomId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("room"),
  );

  const [role, setRole] = useState<Role>(() => resolveInitialRole());
  const [connected, setConnected] = useState(socket.connected);
  const [socketId, setSocketId] = useState<string | null>(socket.id ?? null);
  const [controlState, setControlState] = useState<ControlState>(INITIAL_CONTROL);
  const [fps, setFps] = useState<FpsMode>(30);
  const [fpsSwitching, setFpsSwitching] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTab>("chat");
  const [reconnectSignal, setReconnectSignal] = useState(0);
  const [virtualCursor, setVirtualCursor] = useState({ nx: 0.5, ny: 0.5 });
  const [chatReady, setChatReady] = useState(false);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [roomSettingsOpen, setRoomSettingsOpen] = useState(false);
  const [activeCount, setActiveCount] = useState(1);
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});
  const [systemLogs, setSystemLogs] = useState<SystemLogEntry[]>([]);
  const typingTimersRef = useRef<Map<string, number>>(new Map());
  const prevStreamStatusRef = useRef<StreamStatus | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (data.session) setRole(resolveInitialRole(data.session.user.email));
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
      if (nextSession) {
        setRole(resolveInitialRole(nextSession.user.email));
      } else {
        setActiveRoom(null);
        setPendingRoomId(null);
        syncRoomUrl(null);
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
    if (!userId || !pendingRoomId) return;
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
  }, [userId, pendingRoomId]);

  const activeRoomId = activeRoom?.id ?? null;
  const activeRoomLive = activeRoom?.is_live ?? false;
  const activeRoomLastActive = activeRoom?.last_active_at ?? null;

  const clearTypingTimers = useCallback(() => {
    for (const timer of typingTimersRef.current.values()) window.clearTimeout(timer);
    typingTimersRef.current.clear();
  }, []);

  const resetRoomRealtime = useCallback(() => {
    clearTypingTimers();
    setTypingUsers({});
    setActiveCount(1);
    setSystemLogs([]);
    prevStreamStatusRef.current = null;
  }, [clearTypingTimers]);

  useEffect(() => {
    if (!activeRoomId) {
      clearTypingTimers();
      prevStreamStatusRef.current = null;
      return;
    }

    const timers = typingTimersRef.current;
    prevStreamStatusRef.current = null;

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

    const joinRoom = () => socket.emit("room:join", { roomId: activeRoomId });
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

  const handleStreamStatusChange = useCallback(
    (next: StreamStatus) => {
      const prev = prevStreamStatusRef.current;
      prevStreamStatusRef.current = next;
      if (!activeRoomLive || prev === next || prev === null || next !== "offline") return;
      const text = "Stream disconnected · Retrying...";
      setSystemLogs((logs) => {
        if (logs[logs.length - 1]?.text === text) return logs;
        return [
          ...logs,
          {
            id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            text,
            createdAt: new Date().toISOString(),
          },
        ];
      });
    },
    [activeRoomLive],
  );

  const typingNames = useMemo(() => Object.values(typingUsers), [typingUsers]);

  useEffect(() => {
    if (!activeRoomId) {
      setChatReady(false);
      return;
    }

    let cancelled = false;
    setChatReady(false);

    void (async () => {
      await supabase.rpc("enter_room", { p_room_id: activeRoomId, p_idle_minutes: 5 });
      if (!cancelled) setChatReady(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [activeRoomId]);

  useEffect(() => {
    if (!activeRoomId || !activeRoomLive) return;
    const heartbeat = window.setInterval(() => {
      void supabase
        .from("rooms")
        .update({ last_active_at: new Date().toISOString() })
        .eq("id", activeRoomId);
    }, 60_000);
    return () => window.clearInterval(heartbeat);
  }, [activeRoomId, activeRoomLive]);

  useEffect(() => {
    if (!activeRoomId || activeRoomLive || !activeRoomLastActive) return;
    const checkIdle = () => {
      if (Date.now() - Date.parse(activeRoomLastActive) < 5 * 60_000) return;
      void supabase.rpc("enter_room", { p_room_id: activeRoomId, p_idle_minutes: 5 });
      setPendingRoomId(null);
      setActiveRoom(null);
      syncRoomUrl(null);
    };
    const timer = window.setInterval(checkIdle, 30_000);
    return () => window.clearInterval(timer);
  }, [activeRoomId, activeRoomLive, activeRoomLastActive]);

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
            prev.is_live === next.is_live &&
            prev.whep_url === next.whep_url &&
            prev.cover_url === next.cover_url &&
            prev.created_by === next.created_by &&
            prev.session_started_at === next.session_started_at
              ? prev
              : next,
          );
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [activeRoomId]);

  useEffect(() => {
    const onConnect = () => {
      setConnected(true);
      setSocketId(socket.id ?? null);
      socket.emit("role:register", { role });
    };
    const onDisconnect = () => {
      setConnected(false);
      setSocketId(null);
    };
    const onControlState = (
      next: ControlState & { cursor?: { nx: number; ny: number } },
    ) => {
      setControlState((prev) => {
        if (
          next.cursor &&
          next.controllerId !== null &&
          next.controllerId === socket.id &&
          prev.controllerId !== next.controllerId
        ) {
          setVirtualCursor(next.cursor);
        }
        return next;
      });
    };
    const onObsFps = (next: FpsMode) => {
      setFps(next);
      setFpsSwitching(false);
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("control:state", onControlState);
    socket.on("obs:fps", onObsFps);

    if (socket.connected) onConnect();

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("control:state", onControlState);
      socket.off("obs:fps", onObsFps);
    };
  }, [role]);

  const handleRoleChange = (nextRole: Role) => {
    setRole(nextRole);
    localStorage.setItem("wp:role", nextRole);
    if (socket.connected) socket.emit("role:register", { role: nextRole });
  };

  const handleFpsChange = (nextFps: FpsMode) => {
    if (role !== "host" || nextFps === fps || fpsSwitching) return;
    setFpsSwitching(true);
    socket.emit("obs:set-fps", { fps: nextFps });
    window.setTimeout(() => setFpsSwitching(false), 6000);
  };

  const handleSelectRoom = (room: Room) => {
    resetRoomRealtime();
    setPendingRoomId(null);
    setActiveRoom(room);
    syncRoomUrl(room.id);
  };

  const handleBack = () => {
    resetRoomRealtime();
    setPendingRoomId(null);
    setActiveRoom(null);
    syncRoomUrl(null);
  };

  const handleToggleLive = async (live: boolean) => {
    if (!activeRoom || role !== "host") return;
    if (live) setFps(30);
    const now = new Date().toISOString();
    const updates = live
      ? { is_live: true, session_started_at: now, last_active_at: now }
      : { is_live: false, session_started_at: null, last_active_at: now };
    const { data, error } = await supabase
      .from("rooms")
      .update(updates)
      .eq("id", activeRoom.id)
      .select("*")
      .single();
    if (!error && data) setActiveRoom(data as Room);
  };

  const handleProfileSaved = (saved: Profile) => {
    setProfiles((prev) => ({
      ...prev,
      [saved.id]: saved,
      ...(saved.email ? { [saved.email]: saved } : {}),
    }));
  };

  if (authLoading || (session && pendingRoomId !== null)) {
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
      <HomePage
        userId={session.user.id}
        userEmail={session.user.email ?? ""}
        profile={currentProfile}
        onProfileSaved={handleProfileSaved}
        onSelectRoom={handleSelectRoom}
      />
    );
  }

  const isHost = socketId !== null && controlState.hostId === socketId;
  const isController = socketId !== null && controlState.controllerId === socketId;
  const isPendingSelf = socketId !== null && controlState.pendingRequestId === socketId;
  const canEditCover = role === "host";
  const chatNode = chatReady ? (
    <RoomChat
      roomId={activeRoom.id}
      senderEmail={session.user.email ?? "user"}
      role={role}
      profiles={profiles}
      activeCount={activeCount}
      typingNames={typingNames}
      systemLogs={systemLogs}
    />
  ) : (
    <aside className="flex-1 min-h-0 bg-bg-surface/60 lg:border-l border-border-hairline" />
  );

  return (
    <div className="h-dvh w-full overflow-hidden flex flex-col bg-bg-base text-text-primary">
      <RoomHeader
        roomName={activeRoom.name}
        isLive={activeRoom.is_live}
        onBack={handleBack}
        onSignOut={() => void supabase.auth.signOut()}
        role={role}
        onRoleChange={handleRoleChange}
        fps={fps}
        fpsSwitching={fpsSwitching}
        onFpsChange={handleFpsChange}
        connected={connected}
        isHost={isHost}
        isController={isController}
        isPendingSelf={isPendingSelf}
        hasPendingRequest={controlState.pendingRequestId !== null}
        onRequestControl={() => socket.emit("control:request")}
        onRespondControl={(accept) => socket.emit("control:respond", { accept })}
        onTakeBack={() => socket.emit("control:takeback")}
        onReconnectStream={() => setReconnectSignal((prev) => prev + 1)}
        onOpenRoomSettings={() => setRoomSettingsOpen(true)}
      />

      <main className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_380px] overflow-hidden">
        <VideoStage
          room={activeRoom}
          onToggleLive={(live) => void handleToggleLive(live)}
          role={role}
          fps={fps}
          isController={isController}
          virtualCursor={virtualCursor}
          reconnectSignal={reconnectSignal}
          onStatusChange={handleStreamStatusChange}
        />

        {isDesktop && chatNode}

        {!isDesktop && (
          <>
            <div className="grid shrink-0 grid-cols-2 border-y border-border-hairline bg-bg-surface">
              <button
                type="button"
                onClick={() => setMobileTab("chat")}
                aria-label="Chat tab"
                className={`flex items-center justify-center border-t-2 py-2.5 transition-colors cursor-pointer ${
                  mobileTab === "chat"
                    ? "border-alabaster text-text-primary"
                    : "border-transparent text-text-muted"
                }`}
              >
                <MessageSquare className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => setMobileTab("trackpad")}
                aria-label="Trackpad tab"
                className={`flex items-center justify-center border-t-2 py-2.5 transition-colors cursor-pointer ${
                  mobileTab === "trackpad"
                    ? "border-alabaster text-text-primary"
                    : "border-transparent text-text-muted"
                }`}
              >
                <Keyboard className="h-4 w-4" />
              </button>
            </div>

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {mobileTab === "trackpad" ? (
                <Trackpad
                  isController={isController}
                  cursor={virtualCursor}
                  onCursorChange={setVirtualCursor}
                />
              ) : (
                chatNode
              )}
            </div>
          </>
        )}
      </main>

      {roomSettingsOpen && (
        <RoomSettingsModal
          room={activeRoom}
          canEditCover={canEditCover}
          onUpdated={setActiveRoom}
          onClose={() => setRoomSettingsOpen(false)}
        />
      )}
    </div>
  );
}
