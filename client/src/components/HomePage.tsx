import { useEffect, useState } from "react";
import { Clock, Film, LogOut, Settings } from "lucide-react";
import { supabase } from "../lib/supabase";
import type { Profile, Room } from "../types";
import { ProfileSettingsModal } from "./ProfileSettingsModal";

const IDLE_MS = 5 * 60_000;

function formatElapsed(ms: number): string {
  const totalSec = Math.floor(Math.max(0, ms) / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

interface HomePageProps {
  userId: string;
  userEmail: string;
  profile: Profile | null;
  onProfileSaved: (profile: Profile) => void;
  onSelectRoom: (room: Room) => void;
}

export function HomePage({
  userId,
  userEmail,
  profile,
  onProfileSaved,
  onSelectRoom,
}: HomePageProps) {
  const [room, setRoom] = useState<Room | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const isLiveWithTimer = Boolean(room?.is_live && room.session_started_at);

  useEffect(() => {
    if (!isLiveWithTimer) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isLiveWithTimer]);

  useEffect(() => {
    let active = true;

    const loadRoom = async (checkStale = false) => {
      const { data, error: fetchError } = await supabase
        .from("rooms")
        .select("*")
        .limit(1);

      if (!active) return;
      if (fetchError) {
        setError(fetchError.message);
        setLoading(false);
        return;
      }

      let row = ((data ?? [])[0] as Room | undefined) ?? null;
      if (
        checkStale &&
        row &&
        Date.now() - Date.parse(row.last_active_at) >= IDLE_MS
      ) {
        await supabase.rpc("enter_room", { p_room_id: row.id, p_idle_minutes: 5 });
        const { data: refreshed } = await supabase
          .from("rooms")
          .select("*")
          .eq("id", row.id)
          .single();
        if (!active) return;
        if (refreshed) row = refreshed as Room;
      }

      setRoom(row);
      setLoading(false);
    };

    void loadRoom(true);

    const channel = supabase
      .channel("rooms-list")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "rooms" },
        () => void loadRoom(false),
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, []);

  const displayName = profile?.username || userEmail.split("@")[0] || "User";
  const initial = displayName.charAt(0).toUpperCase();

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-ink">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-border bg-surface px-4 text-xs">
        <span className="font-semibold tracking-tight">WatchParty</span>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-full border border-border bg-bg py-0.5 pr-2.5 pl-0.5">
            {profile?.avatar_url ? (
              <img
                src={profile.avatar_url}
                alt={displayName}
                className="h-5 w-5 rounded-full object-cover"
              />
            ) : (
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-surface text-[10px] font-semibold text-accent">
                {initial}
              </span>
            )}
            <span className="hidden max-w-28 truncate text-ink sm:inline">{displayName}</span>
          </div>
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            aria-label="Profile settings"
            className="inline-flex items-center justify-center rounded border border-border bg-bg p-1.5 text-muted transition-colors hover:border-accent hover:text-ink"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void supabase.auth.signOut()}
            className="inline-flex items-center gap-1.5 rounded border border-border bg-bg px-2.5 py-1 text-ink transition-colors hover:border-accent"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-8">
        {error && <p className="text-xs text-red-400">{error}</p>}

        {loading && <p className="text-xs text-muted">Loading room...</p>}

        {!loading && room && (() => {
          const startedAt =
            room.is_live && room.session_started_at ? Date.parse(room.session_started_at) : null;

          return (
            <button
              type="button"
              onClick={() => onSelectRoom(room)}
              className="w-full overflow-hidden rounded-lg border border-border bg-surface text-left transition-colors hover:border-accent"
            >
              <div className="aspect-video w-full overflow-hidden bg-bg">
                {room.cover_url ? (
                  <img
                    src={room.cover_url}
                    alt={room.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-surface via-bg to-bg text-muted/60">
                    <Film className="h-7 w-7" />
                  </div>
                )}
              </div>

              <div className="flex flex-col items-start gap-1 p-3">
                <span className="w-full truncate text-sm font-medium text-ink">
                  {room.name}
                </span>
                <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      room.is_live ? "bg-accent" : "bg-muted"
                    }`}
                  />
                  {room.is_live ? "LIVE" : "Offline"}
                  {startedAt !== null && (
                    <span className="ml-1 inline-flex items-center gap-1 font-mono text-xs tabular-nums text-muted">
                      <Clock className="h-3 w-3" />
                      {formatElapsed(now - startedAt)}
                    </span>
                  )}
                </span>
              </div>
            </button>
          );
        })()}
      </main>

      {profileOpen && (
        <ProfileSettingsModal
          userId={userId}
          email={userEmail}
          profile={profile}
          onSaved={onProfileSaved}
          onClose={() => setProfileOpen(false)}
        />
      )}
    </div>
  );
}
