import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { Keyboard, MessageSquare } from "lucide-react";
import { AuthGate } from "./components/AuthGate";
import { ChatPanel } from "./components/ChatPanel";
import { HomePage } from "./components/HomePage";
import { RoomSettingsModal } from "./components/RoomSettingsModal";
import { StreamStage } from "./components/StreamStage";
import { TopBar } from "./components/TopBar";
import { Trackpad } from "./components/Trackpad";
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
    () => window.matchMedia("(min-width: 768px)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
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
    setPendingRoomId(null);
    setActiveRoom(room);
    syncRoomUrl(room.id);
  };

  const handleBack = () => {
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
      <div className="flex h-dvh items-center justify-center bg-bg text-xs text-muted">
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
    <ChatPanel
      roomId={activeRoom.id}
      senderEmail={session.user.email ?? "user"}
      role={role}
      profiles={profiles}
    />
  ) : (
    <div className="flex-1 bg-bg" />
  );

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg text-ink">
      <TopBar
        roomName={activeRoom.name}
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

      <div className="flex min-h-0 shrink-0 flex-col md:flex-1 md:flex-row">
        <StreamStage
          room={activeRoom}
          onToggleLive={(live) => void handleToggleLive(live)}
          role={role}
          fps={fps}
          isController={isController}
          virtualCursor={virtualCursor}
          reconnectSignal={reconnectSignal}
        />

        {isDesktop && (
          <aside className="hidden shrink-0 border-l border-border bg-surface md:flex md:w-80 md:flex-col lg:w-96">
            {chatNode}
          </aside>
        )}
      </div>

      <div className="grid shrink-0 grid-cols-2 border-y border-border bg-surface md:hidden">
        <button
          type="button"
          onClick={() => setMobileTab("chat")}
          aria-label="Chat tab"
          className={`flex items-center justify-center border-t-2 py-2.5 transition-colors ${
            mobileTab === "chat" ? "border-accent text-ink" : "border-transparent text-muted"
          }`}
        >
          <MessageSquare className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={() => setMobileTab("trackpad")}
          aria-label="Trackpad tab"
          className={`flex items-center justify-center border-t-2 py-2.5 transition-colors ${
            mobileTab === "trackpad" ? "border-accent text-ink" : "border-transparent text-muted"
          }`}
        >
          <Keyboard className="h-4 w-4" />
        </button>
      </div>

      {!isDesktop && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:hidden">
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
      )}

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
