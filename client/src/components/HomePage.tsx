import { useCallback, useEffect, useRef, useState } from "react";
import { Film, LogOut, Pencil, Plus, Settings, Trash2 } from "lucide-react";
import { supabase } from "../lib/supabase";
import type { Profile, Room } from "../types";
import { CreateRoomModal } from "./CreateRoomModal";
import { FleroLogo } from "./FleroLogo";
import { ProfileSettingsModal } from "./ProfileSettingsModal";
import { RoomSettingsModal } from "./RoomSettingsModal";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface HomePageProps {
  userId: string;
  userEmail: string;
  profile: Profile | null;
  inviteError?: string | null;
  onProfileSaved: (profile: Profile) => void;
  onSelectRoom: (room: Room) => void;
}

function resolveName(entry?: { username?: string | null; email?: string | null }): string {
  return entry?.username || entry?.email?.split("@")[0] || "User";
}

function resolveCreatorName(
  room: Room,
  profiles: Record<string, Profile>,
  userId: string,
  userEmail: string,
  displayName: string,
): string | null {
  const createdBy = room.created_by;
  if (!createdBy) return null;
  if (createdBy === userId || createdBy === userEmail) return displayName;
  const matched = profiles[createdBy];
  if (matched) return resolveName(matched);
  if (createdBy.includes("@")) return createdBy.split("@")[0];
  return UUID_RE.test(createdBy) ? null : createdBy;
}

function indexProfiles(rows: Profile[]): Record<string, Profile> {
  const map: Record<string, Profile> = {};
  for (const row of rows) {
    map[row.id] = row;
    if (row.email) map[row.email] = row;
  }
  return map;
}

interface RoomCardProps {
  room: Room;
  isOwner: boolean;
  creatorName: string | null;
  busy: boolean;
  onEnter: (room: Room) => void;
  onEdit: (room: Room) => void;
  onDelete: (room: Room) => void;
  onLeave: (room: Room) => void;
}

function RoomCard({
  room,
  isOwner,
  creatorName,
  busy,
  onEnter,
  onEdit,
  onDelete,
  onLeave,
}: RoomCardProps) {
  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-border-hairline bg-bg-surface transition-colors duration-200 hover:border-border-strong flero-card-in">
      <div className="relative aspect-video w-full overflow-hidden border-b border-border-hairline bg-[#0d0d10]">
        {room.cover_url ? (
          <img
            src={room.cover_url}
            alt={room.name}
            className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03] motion-reduce:transition-none"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-text-muted/60">
            <Film className="h-8 w-8" strokeWidth={1.5} />
          </div>
        )}

        <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-lg border border-border-hairline bg-bg-base/80 px-2.5 py-1 font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-text-secondary backdrop-blur-sm">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              room.is_live ? "bg-live flero-pulse-dot" : "bg-text-muted"
            }`}
          />
          {room.is_live ? "LIVE" : "OFFLINE"}
        </span>

        <span
          className={`absolute top-3 right-3 rounded-lg border px-2.5 py-1 font-mono text-[10px] font-medium uppercase tracking-[0.16em] backdrop-blur-sm ${
            isOwner
              ? "border-champagne/40 bg-[#1c1a16]/85 text-champagne"
              : "border-border-hairline bg-bg-base/80 text-text-secondary"
          }`}
        >
          {isOwner ? "OWNER" : "MEMBER"}
        </span>
      </div>

      <div className="flex flex-1 flex-col justify-between gap-4 p-4">
        <div className="min-w-0">
          <h2 className="truncate font-sans text-lg font-semibold tracking-[-0.02em] text-text-primary">
            {room.name}
          </h2>
          <p className="mt-1 truncate text-xs text-text-secondary">
            {isOwner
              ? "Created by you"
              : creatorName
                ? `Hosted by ${creatorName}`
                : "Joined via invite"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => onEnter(room)}
            className="h-9 flex-1 rounded-xl bg-alabaster px-4 text-xs font-semibold text-bg-base transition-all duration-150 hover:bg-alabaster-hover active:scale-[0.98] disabled:opacity-50 cursor-pointer"
          >
            Enter Room
          </button>

          {isOwner ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => onEdit(room)}
                aria-label={`Edit ${room.name}`}
                title="Room settings"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border-hairline bg-bg-base text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary disabled:opacity-50 cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onDelete(room)}
                aria-label={`Delete ${room.name}`}
                title="Delete room"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border-hairline bg-bg-base text-text-secondary transition-colors hover:border-live/50 hover:text-live disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => onLeave(room)}
              title="Leave room"
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-border-hairline bg-bg-base px-3 text-xs font-medium text-text-secondary transition-colors hover:border-live/50 hover:text-live disabled:opacity-50 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Leave</span>
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

export function HomePage({
  userId,
  userEmail,
  profile,
  inviteError = null,
  onProfileSaved,
  onSelectRoom,
}: HomePageProps) {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyRoomId, setBusyRoomId] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const settingsAnchorRef = useRef<HTMLDivElement>(null);

  const loadRooms = useCallback(async () => {
    const { data, error: fetchError } = await supabase
      .from("rooms")
      .select("*")
      .order("created_at", { ascending: false });

    if (fetchError) {
      setError(fetchError.message);
      setLoading(false);
      return;
    }

    setRooms((data ?? []) as Room[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    void loadRooms();

    void (async () => {
      const { data } = await supabase
        .from("profiles")
        .select("id,email,username,avatar_url");
      if (active && data) setProfiles(indexProfiles(data as Profile[]));
    })();

    const channel = supabase
      .channel(`rooms-dashboard-${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "rooms" }, () => {
        void loadRooms();
      })
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "room_members", filter: `user_id=eq.${userId}` },
        () => void loadRooms(),
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [loadRooms, userId]);

  const handleDeleteRoom = async (room: Room) => {
    if (!window.confirm(`Delete "${room.name}"? This cannot be undone.`)) return;
    setBusyRoomId(room.id);
    setError(null);
    const { error: deleteError } = await supabase.from("rooms").delete().eq("id", room.id);
    setBusyRoomId(null);
    if (deleteError) {
      setError(deleteError.message);
      return;
    }
    setRooms((prev) => prev.filter((item) => item.id !== room.id));
  };

  const handleLeaveRoom = async (room: Room) => {
    if (!window.confirm(`Leave "${room.name}"?`)) return;
    setBusyRoomId(room.id);
    setError(null);
    const { error: leaveError } = await supabase
      .from("room_members")
      .delete()
      .eq("room_id", room.id)
      .eq("user_id", userId);
    setBusyRoomId(null);
    if (leaveError) {
      setError(leaveError.message);
      return;
    }
    setRooms((prev) => prev.filter((item) => item.id !== room.id));
  };

  const displayName = profile?.username || userEmail.split("@")[0] || "User";
  const initial = displayName.charAt(0).toUpperCase();
  const visibleError = error ?? inviteError;

  return (
    <div className="relative flex min-h-dvh flex-col overflow-x-hidden bg-bg-base text-text-primary">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="flero-ambient-breathe absolute -top-40 left-1/4 h-[520px] w-[520px] rounded-full"
          style={{
            background: "radial-gradient(circle, rgba(200, 182, 146, 0.05) 0%, transparent 70%)",
          }}
        />
      </div>

      <header className="relative z-30 flex h-16 w-full shrink-0 items-center justify-between border-b border-border-hairline px-6 lg:px-10">
        <FleroLogo />

        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border-hairline bg-bg-elevated text-xs font-semibold text-text-primary">
              {profile?.avatar_url ? (
                <img
                  src={profile.avatar_url}
                  alt={displayName}
                  className="h-full w-full object-cover"
                />
              ) : (
                initial
              )}
            </span>
            <span className="hidden max-w-36 truncate text-sm font-medium text-text-primary sm:inline">
              {displayName}
            </span>
          </div>

          <div ref={settingsAnchorRef} className="relative">
            <button
              type="button"
              onClick={() => setProfileOpen((prev) => !prev)}
              aria-label="Profile settings"
              aria-expanded={profileOpen}
              className="cursor-pointer rounded-lg p-1.5 text-text-secondary transition-colors duration-150 hover:text-text-primary"
            >
              <Settings className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
            </button>

            <ProfileSettingsModal
              isOpen={profileOpen}
              anchorRef={settingsAnchorRef}
              userId={userId}
              email={userEmail}
              profile={profile}
              onSaved={onProfileSaved}
              onClose={() => setProfileOpen(false)}
            />
          </div>

          <button
            type="button"
            onClick={() => void supabase.auth.signOut()}
            className="cursor-pointer rounded-lg border border-border-hairline bg-bg-surface px-4 py-1.5 text-sm font-medium text-text-secondary transition-all duration-200 hover:border-border-strong hover:bg-bg-elevated hover:text-text-primary active:scale-95"
          >
            Sign Out
          </button>
        </div>
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-[1320px] flex-1 flex-col px-6 py-8 lg:px-10">
        <section className="mb-8 flex flex-wrap items-end justify-between gap-4 flero-form-in">
          <div>
            <p className="mb-2 font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-champagne">
              WATCH ROOMS
            </p>
            <h1 className="font-sans text-2xl font-semibold tracking-[-0.025em] text-text-primary sm:text-3xl">
              Welcome back, {displayName}.
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              Create a room or jump back into an existing screening.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="flero-btn-sheen inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-xl bg-alabaster px-5 text-sm font-semibold text-bg-base transition-all duration-150 hover:bg-alabaster-hover active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" strokeWidth={2.25} />
            <span>New Room</span>
          </button>
        </section>

        {visibleError && (
          <div className="mb-6 rounded-xl border border-live/40 bg-live/10 px-4 py-3 text-xs text-live">
            {visibleError}
          </div>
        )}

        {loading && (
          <div className="flex flex-1 items-center justify-center py-20 text-xs text-text-muted">
            Loading rooms...
          </div>
        )}

        {!loading && rooms.length === 0 && (
          <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-border-hairline bg-bg-surface/40 px-6 py-20 text-center">
            <Film className="mb-3 h-8 w-8 text-text-muted" strokeWidth={1.5} />
            <h2 className="text-base font-semibold text-text-primary">No watch rooms yet</h2>
            <p className="mt-1 max-w-sm text-sm text-text-secondary">
              Create your first room to start streaming, or open an invite link shared by a friend.
            </p>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="mt-5 inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-alabaster px-5 text-sm font-semibold text-bg-base transition-colors hover:bg-alabaster-hover"
            >
              <Plus className="h-4 w-4" />
              <span>New Room</span>
            </button>
          </div>
        )}

        {!loading && rooms.length > 0 && (
          <section className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {rooms.map((room) => (
              <RoomCard
                key={room.id}
                room={room}
                isOwner={room.created_by === userId}
                creatorName={resolveCreatorName(room, profiles, userId, userEmail, displayName)}
                busy={busyRoomId === room.id}
                onEnter={onSelectRoom}
                onEdit={setEditingRoom}
                onDelete={(r) => void handleDeleteRoom(r)}
                onLeave={(r) => void handleLeaveRoom(r)}
              />
            ))}
          </section>
        )}
      </main>

      {createOpen && (
        <CreateRoomModal
          userId={userId}
          onCreated={(created) => setRooms((prev) => [created, ...prev.filter((r) => r.id !== created.id)])}
          onClose={() => setCreateOpen(false)}
        />
      )}

      {editingRoom && (
        <RoomSettingsModal
          room={editingRoom}
          canEditCover={editingRoom.created_by === userId}
          onUpdated={(updated) =>
            setRooms((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
          }
          onClose={() => setEditingRoom(null)}
        />
      )}
    </div>
  );
}
