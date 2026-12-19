import { useEffect, useState, type FormEvent } from "react";
import { Clock, LogOut, Plus, Trash2 } from "lucide-react";
import { supabase } from "../lib/supabase";
import type { Room } from "../types";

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
  userEmail: string;
  onSelectRoom: (room: Room) => void;
}

export function HomePage({ userEmail, onSelectRoom }: HomePageProps) {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let active = true;

    const loadRooms = async () => {
      const { data, error: fetchError } = await supabase
        .from("rooms")
        .select("*")
        .order("created_at", { ascending: true });

      if (!active) return;
      if (fetchError) {
        setError(fetchError.message);
      } else {
        setRooms((data ?? []) as Room[]);
      }
      setLoading(false);
    };

    void loadRooms();

    const channel = supabase
      .channel("rooms-list")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "rooms" },
        () => void loadRooms(),
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, []);

  const handleCreate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;

    setCreating(true);
    setError(null);
    const { error: insertError } = await supabase.from("rooms").insert({ name: trimmed });
    if (insertError) {
      setError(insertError.message);
    } else {
      setName("");
    }
    setCreating(false);
  };

  const handleDelete = async (roomId: string) => {
    if (rooms.length <= 1) return;
    setError(null);
    const { error: deleteError } = await supabase.from("rooms").delete().eq("id", roomId);
    if (deleteError) setError(deleteError.message);
  };

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-ink">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-border bg-surface px-4 text-xs">
        <span className="font-semibold tracking-tight">WatchParty</span>
        <div className="flex items-center gap-3">
          <span className="hidden text-muted sm:inline">{userEmail}</span>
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

      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-5 px-4 py-8">
        <form onSubmit={(e) => void handleCreate(e)} className="flex gap-2">
          <input
            type="text"
            placeholder="New room name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="min-w-0 flex-1 rounded border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted outline-none focus:border-accent"
          />
          <button
            type="submit"
            disabled={creating || !name.trim()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded bg-accent px-3.5 py-2 text-sm font-medium text-bg transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>Create Room</span>
          </button>
        </form>

        {error && <p className="text-xs text-red-400">{error}</p>}

        {loading ? (
          <p className="text-xs text-muted">Loading rooms...</p>
        ) : (
          <div className="grid gap-2.5 sm:grid-cols-2">
            {rooms.map((room) => {
              const startedAt = room.session_started_at ? Date.parse(room.session_started_at) : null;
              const isActive = startedAt !== null && now - Date.parse(room.last_active_at) < IDLE_MS;

              return (
                <div
                  key={room.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface p-3 transition-colors hover:border-accent"
                >
                  <button
                    type="button"
                    onClick={() => onSelectRoom(room)}
                    className="flex min-w-0 flex-1 flex-col items-start gap-1 text-left"
                  >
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
                      {isActive && (
                        <span className="ml-1 inline-flex items-center gap-1 font-mono text-xs tabular-nums text-muted">
                          <Clock className="h-3 w-3" />
                          {formatElapsed(now - startedAt)}
                        </span>
                      )}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={rooms.length <= 1}
                    onClick={() => void handleDelete(room.id)}
                    aria-label={`Delete ${room.name}`}
                    className="rounded p-1.5 text-muted transition-colors hover:text-red-400 disabled:pointer-events-none disabled:opacity-30"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
