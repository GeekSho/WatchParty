import { useEffect, useRef, useState } from "react";
import { Settings } from "lucide-react";
import { supabase } from "../lib/supabase";
import type { Profile, Role, Room } from "../types";
import { FleroLogo } from "./FleroLogo";
import { InviteReelArtwork } from "./InviteReelArtwork";
import { ProfileSettingsModal } from "./ProfileSettingsModal";

const IDLE_MS = 5 * 60_000;
const MAX_VISIBLE_AVATARS = 4;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RoomParticipant {
  id: string;
  username?: string | null;
  email?: string | null;
  avatar_url?: string | null;
}

interface HomePageProps {
  userId: string;
  userEmail: string;
  profile: Profile | null;
  role?: Role;
  participants?: RoomParticipant[];
  onProfileSaved: (profile: Profile) => void;
  onSelectRoom: (room: Room) => void;
}

function resolveRole(email: string, explicitRole?: Role): Role {
  if (explicitRole) return explicitRole;
  const saved = localStorage.getItem("wp:role");
  if (saved === "host" || saved === "guest") return saved;
  return import.meta.env.VITE_HOST_EMAIL &&
    email === import.meta.env.VITE_HOST_EMAIL
    ? "host"
    : "guest";
}

function resolveName(entry?: {
  username?: string | null;
  email?: string | null;
}): string {
  return entry?.username || entry?.email?.split("@")[0] || "Guest";
}

function resolveCreatorName(
  room: Room | null,
  profiles: Record<string, Profile>,
  userId: string,
  userEmail: string,
  displayName: string,
  role: Role,
): string | null {
  const createdBy = room?.created_by;
  if (!createdBy) return role === "host" ? displayName : null;
  if (createdBy === userId || createdBy === userEmail) return displayName;
  const matched = profiles[createdBy];
  if (matched) return resolveName(matched);
  if (createdBy.includes("@")) return createdBy.split("@")[0];
  return UUID_RE.test(createdBy) ? null : createdBy;
}

async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  textarea.remove();
  return ok;
}

export function HomePage({
  userId,
  userEmail,
  profile,
  role,
  participants = [],
  onProfileSaved,
  onSelectRoom,
}: HomePageProps) {
  const [room, setRoom] = useState<Room | null>(null);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const settingsAnchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null)
        window.clearTimeout(copyTimerRef.current);
    };
  }, []);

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
        await supabase.rpc("enter_room", {
          p_room_id: row.id,
          p_idle_minutes: 5,
        });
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
    void (async () => {
      const { data } = await supabase
        .from("profiles")
        .select("id,email,username,avatar_url");
      if (!active || !data) return;
      const map: Record<string, Profile> = {};
      for (const row of data as Profile[]) {
        map[row.id] = row;
        if (row.email) map[row.email] = row;
      }
      setProfiles(map);
    })();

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
  const resolvedRole = resolveRole(userEmail, role);
  const creatorName = resolveCreatorName(
    room,
    profiles,
    userId,
    userEmail,
    displayName,
    resolvedRole,
  );
  const seatCount = participants.length;
  const visibleParticipants = participants.slice(0, MAX_VISIBLE_AVATARS);
  const overflowCount = Math.max(0, seatCount - MAX_VISIBLE_AVATARS);
  const isLive = Boolean(room?.is_live);

  const handleCopyInvite = async () => {
    if (!room) return;
    const url = `${window.location.origin}/?room=${encodeURIComponent(room.id)}`;
    if (!(await copyText(url))) return;
    setCopied(true);
    if (copyTimerRef.current !== null)
      window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="min-h-dvh lg:h-dvh lg:overflow-hidden bg-bg-base text-text-primary flex flex-col relative overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div
          className="absolute -top-40 left-1/4 h-[520px] w-[520px] rounded-full flero-ambient-breathe"
          style={{
            background:
              "radial-gradient(circle, rgba(200, 182, 146, 0.05) 0%, transparent 70%)",
          }}
        />
        <div
          className="absolute -bottom-48 right-1/6 h-[460px] w-[460px] rounded-full flero-ambient-breathe"
          style={{
            animationDelay: "-6s",
            background:
              "radial-gradient(circle, rgba(200, 182, 146, 0.035) 0%, transparent 70%)",
          }}
        />
      </div>

      <header className="relative z-30 w-full h-16 shrink-0 border-b border-border-hairline px-6 lg:px-10 flex items-center justify-between">
        <FleroLogo className="[&>span:first-child]:transition-colors [&>span:first-child]:duration-200 hover:[&>span:first-child]:border-border-strong" />

        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-full bg-bg-elevated border border-border-hairline overflow-hidden flex items-center justify-center text-xs font-semibold text-text-primary shrink-0">
              {profile?.avatar_url ? (
                <img
                  src={profile.avatar_url}
                  alt={displayName}
                  className="w-full h-full object-cover"
                />
              ) : (
                initial
              )}
            </span>
            <span className="hidden sm:inline max-w-36 truncate text-sm font-medium text-text-primary">
              {displayName}
            </span>
          </div>

          <div ref={settingsAnchorRef} className="relative">
            <button
              type="button"
              onClick={() => setProfileOpen((prev) => !prev)}
              aria-label="Profile settings"
              aria-expanded={profileOpen}
              className="p-1.5 rounded-lg text-text-secondary hover:text-text-primary transition-colors duration-150 cursor-pointer"
            >
              <Settings
                className="w-[18px] h-[18px]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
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
            className="px-4 py-1.5 rounded-lg bg-bg-surface border border-border-hairline hover:border-border-strong hover:bg-bg-elevated text-sm font-medium text-text-secondary hover:text-text-primary transition-all duration-200 active:scale-95 cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </header>

      <main className="relative z-10 flex-1 min-h-0 w-full px-6 lg:px-10 py-4 lg:py-5 flex flex-col justify-center">
        <section className="mb-4 lg:mb-5 shrink-0 flero-form-in">
          <h1 className="font-sans text-2xl sm:text-[30px] font-semibold tracking-[-0.025em] leading-tight text-text-primary">
            Welcome back, {displayName}.
          </h1>
          <p className="font-sans text-sm text-text-secondary mt-1">
            Your private cinema is ready.
          </p>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 w-full items-stretch min-h-0 lg:max-h-[calc(100dvh-215px)]">
          <section
            className="group lg:col-span-8 rounded-2xl bg-bg-surface border border-border-hairline overflow-hidden flex flex-col min-h-0 transition-colors duration-300 hover:border-border-strong flero-card-in"
            style={{ animationDelay: "60ms" }}
          >
            <div className="relative flex-1 min-h-[220px] lg:min-h-0 w-full bg-[#0d0d10] border-b border-border-hairline overflow-hidden">
              {room?.cover_url ? (
                <img
                  src={room.cover_url}
                  alt={room.name}
                  className="w-full h-full object-cover scale-[1.03] opacity-100 transition-transform duration-500 ease-out group-hover:scale-[1.06] motion-reduce:transition-none motion-reduce:group-hover:scale-[1.03]"
                />
              ) : null}

              <span className="absolute top-4 left-4 inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-bg-base/80 backdrop-blur-sm border border-border-hairline text-[11px] font-mono font-medium tracking-[0.18em] uppercase text-text-secondary">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isLive ? "bg-live flero-pulse-dot" : "bg-text-muted"
                  }`}
                />
                {isLive ? "LIVE" : "OFFLINE"}
              </span>

              <span className="absolute top-4 right-4 px-3 py-1.5 rounded-lg bg-[#1c1a16]/85 backdrop-blur-sm border border-champagne/40 text-[11px] font-mono font-medium tracking-[0.18em] uppercase text-champagne">
                {resolvedRole.toUpperCase()}
              </span>
            </div>

            <div className="px-5 py-4 shrink-0 flex flex-wrap items-center justify-between gap-4 bg-bg-surface">
              <div className="min-w-0">
                <h2 className="font-sans text-xl font-semibold tracking-[-0.025em] text-text-primary truncate">
                  {loading
                    ? "Loading room..."
                    : (room?.name ?? "No room available")}
                </h2>
                <p className="mt-1 font-sans text-sm text-text-secondary flex flex-wrap items-center gap-x-2">
                  {error ? (
                    <span className="text-live">{error}</span>
                  ) : (
                    <span>
                      {seatCount} {seatCount === 1 ? "seat" : "seats"} · Private
                      room
                      {creatorName ? ` · Created by ${creatorName}` : ""}
                    </span>
                  )}
                </p>
              </div>

              <div className="flex items-center gap-4 sm:gap-5">
                <div className="flex flex-col items-center">
                  <div className="flex items-center -space-x-2">
                    {seatCount === 0 ? (
                      <span
                        className="w-8 h-8 rounded-full bg-bg-elevated border border-border-hairline text-text-muted flex items-center justify-center"
                        title="No active participants"
                      >
                        <svg
                          className="w-4 h-4"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.75"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M5 10V7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3" />
                          <path d="M4 13a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3H4z" />
                          <path d="M6 16v3M18 16v3" />
                        </svg>
                      </span>
                    ) : (
                      visibleParticipants.map((person) => {
                        const name = resolveName(person);
                        return (
                          <span
                            key={person.id}
                            title={name}
                            className="relative w-8 h-8 rounded-full border-2 border-bg-surface bg-bg-elevated overflow-hidden flex items-center justify-center text-xs font-semibold text-text-primary transition-transform duration-200 hover:-translate-y-0.5 hover:z-10"
                          >
                            {person.avatar_url ? (
                              <img
                                src={person.avatar_url}
                                alt={name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              name.charAt(0).toUpperCase()
                            )}
                          </span>
                        );
                      })
                    )}
                    {overflowCount > 0 && (
                      <span
                        title={`${overflowCount} more watching`}
                        className="relative w-8 h-8 rounded-full bg-bg-surface border border-champagne/40 text-champagne font-mono text-[11px] font-semibold flex items-center justify-center overflow-hidden transition-transform duration-200 hover:-translate-y-0.5 hover:z-10"
                      >
                        <span
                          className="absolute inset-0 bg-champagne/15"
                          aria-hidden="true"
                        />
                        <span className="relative">+{overflowCount}</span>
                      </span>
                    )}
                  </div>
                  <span className="font-sans text-xs text-text-muted mt-1 text-center whitespace-nowrap">
                    {seatCount >= 1
                      ? `${seatCount}-person sync`
                      : "Ready to sync"}
                  </span>
                </div>

                <span
                  className="h-9 w-px bg-border-hairline hidden sm:block"
                  aria-hidden="true"
                />

                <button
                  type="button"
                  disabled={!room}
                  onClick={() => room && onSelectRoom(room)}
                  className="h-10 px-6 rounded-xl bg-alabaster hover:bg-alabaster-hover text-bg-base font-semibold text-sm transition-all duration-200 active:scale-[0.98] cursor-pointer flero-btn-sheen disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  Enter Room
                </button>
              </div>
            </div>
          </section>

          <aside
            className="lg:col-span-4 rounded-2xl bg-bg-surface border border-border-hairline p-5 flex flex-col justify-between min-h-0 transition-colors duration-300 hover:border-border-strong flero-card-in"
            style={{ animationDelay: "130ms" }}
          >
            <div className="flex-1 min-h-0 flex items-center justify-center py-0 overflow-visible">
              <InviteReelArtwork className="w-full max-w-[375px] max-h-full" />
            </div>

            <div className="shrink-0">
              <p className="text-[11px] font-mono font-semibold tracking-[0.18em] uppercase text-champagne mb-1.5">
                INVITE PASS
              </p>
              <h2 className="font-sans text-xl font-semibold tracking-[-0.025em] text-text-primary mb-1.5">
                Invite your guest
              </h2>
              <p className="font-sans text-sm text-text-secondary leading-relaxed mb-4">
                Share the private link with your partner to start synchronized
                watching.
              </p>
              <button
                type="button"
                disabled={!room}
                onClick={() => void handleCopyInvite()}
                className={`w-full h-10 rounded-xl border text-sm font-medium text-champagne transition-all duration-200 active:scale-[0.985] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  copied
                    ? "border-champagne/70 bg-champagne/15"
                    : "bg-bg-base/60 border-border-hairline hover:border-champagne/50 hover:bg-champagne/10"
                }`}
              >
                {copied ? (
                  <>
                    <svg
                      className="w-4 h-4 flero-check-pop"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                    <span>Copied Invite Link</span>
                  </>
                ) : (
                  <span>Copy Invite Link</span>
                )}
              </button>
            </div>
          </aside>
        </div>
      </main>

      <footer className="relative z-10 shrink-0 py-3 text-center bg-transparent">
        <span className="text-[11px] font-mono font-medium tracking-[0.18em] uppercase text-text-muted">
          INVITE ONLY
        </span>
      </footer>
    </div>
  );
}
