import { useState, type FormEvent } from "react";
import { supabase } from "../lib/supabase";
import { FleroLogo } from "./FleroLogo";
import { LoginArtwork } from "./LoginArtwork";

const INPUT_CLASS =
  "h-[52px] w-full rounded-xl border border-border-hairline bg-bg-surface px-4 text-base text-text-primary placeholder:text-text-muted outline-none transition-all duration-200 focus:border-champagne/50 focus:ring-2 focus:ring-champagne/15";

const LABEL_CLASS =
  "mb-2.5 block font-mono text-xs font-semibold uppercase tracking-[0.16em] text-text-secondary";

function EyeIcon({ visible }: { visible: boolean }) {
  return (
    <svg
      className="h-5 w-5"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
      <circle
        cx="12"
        cy="12"
        r="2.75"
        style={{
          transformBox: "fill-box",
          transformOrigin: "center",
          transform: visible ? "scale(1)" : "scale(0.7)",
          opacity: visible ? 1 : 0.55,
          transition: "transform 200ms var(--ease-ui), opacity 200ms var(--ease-ui)",
        }}
      />
      <line
        x1="3"
        y1="3"
        x2="21"
        y2="21"
        strokeDasharray="26"
        strokeDashoffset={visible ? 26 : 0}
        style={{ transition: "stroke-dashoffset 200ms var(--ease-ui)" }}
      />
    </svg>
  );
}

export function AuthGate() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    const { error: authError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (authError) {
      setError(authError.message);
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-bg-base text-text-primary">
      <div className="flero-ambient-breathe pointer-events-none absolute -top-24 -right-[6%] h-[560px] w-[620px] rounded-full bg-[radial-gradient(circle,rgba(200,182,146,0.06)_0%,transparent_70%)]" />
      <div
        className="flero-ambient-breathe pointer-events-none absolute -bottom-28 -left-[4%] h-[580px] w-[680px] rounded-full bg-[radial-gradient(circle,rgba(200,182,146,0.055)_0%,transparent_70%)]"
        style={{ animationDelay: "6s" }}
      />

      <header
        className="flero-enter relative z-10 flex h-20 shrink-0 items-center justify-between border-b border-border-hairline px-8 lg:px-12"
        style={{ animationDelay: "0ms" }}
      >
        <div className="rounded-lg border border-transparent transition-colors duration-200 hover:border-champagne/40">
          <FleroLogo />
        </div>
        <div className="flex items-center gap-3">
          <span
            className="flero-pulse-dot h-2.5 w-2.5 rounded-full bg-champagne"
            aria-hidden="true"
          />
          <span className="font-mono text-xs font-medium uppercase tracking-[0.2em] text-champagne/85 sm:text-[13px]">
            SYNCED PRIVATE SCREENING
          </span>
        </div>
      </header>

      <main className="relative z-10 flex flex-1 items-center justify-center px-8 py-10 lg:px-14">
        <div className="grid w-full max-w-[1320px] grid-cols-1 items-center gap-12 lg:grid-cols-2 lg:gap-16">
          <LoginArtwork />

          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="mx-auto w-full max-w-[420px] lg:mx-0 lg:justify-self-end lg:mr-20"
          >
            <div className="flero-enter" style={{ animationDelay: "120ms" }}>
              <p className="mb-3 font-mono text-xs font-semibold uppercase tracking-[0.22em] text-champagne">
                ROOM ACCESS
              </p>
              <h1 className="mb-2.5 text-4xl font-bold tracking-tight text-text-primary">
                Join the Room
              </h1>
              <p className="mb-9 text-base font-normal text-text-secondary">
                Grab your seat and enter to sync screens.
              </p>
            </div>

            <div className="space-y-6">
              <div className="flero-enter" style={{ animationDelay: "175ms" }}>
                <label htmlFor="auth-email" className={LABEL_CLASS}>
                  EMAIL
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@domain.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>

              <div className="flero-enter" style={{ animationDelay: "230ms" }}>
                <label htmlFor="auth-password" className={LABEL_CLASS}>
                  PASSWORD
                </label>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="current-password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`${INPUT_CLASS} pr-12`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 cursor-pointer text-text-secondary transition-transform duration-150 hover:text-text-primary active:scale-90"
                  >
                    <EyeIcon visible={showPassword} />
                  </button>
                </div>
              </div>
            </div>

            {error && (
              <p key={error} className="flero-shake mt-4 text-xs text-live">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              style={{ animationDelay: "285ms" }}
              className="flero-enter flero-btn-sheen mt-7 h-[52px] w-full cursor-pointer rounded-xl bg-alabaster text-base font-semibold text-bg-base transition-all duration-200 hover:bg-alabaster-hover active:scale-[0.985] disabled:opacity-50"
            >
              {submitting ? "Signing in..." : "Enter Room"}
            </button>

            <p
              style={{ animationDelay: "330ms" }}
              className="flero-enter mt-5 text-center font-mono text-xs uppercase tracking-[0.2em] text-text-muted"
            >
              INVITE ONLY
            </p>
          </form>
        </div>
      </main>
    </div>
  );
}
