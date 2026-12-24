import { useState, type FormEvent } from "react";
import { AnimatePresence, motion, MotionConfig } from "motion/react";
import { supabase } from "../lib/supabase";
import { FleroLogo } from "./FleroLogo";
import { LoginArtwork } from "./LoginArtwork";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

const PILL_SPRING = {
  type: "spring",
  visualDuration: 0.22,
  bounce: 0,
} as const;

const HEADER_VARIANTS = {
  initial: (dir: number) => ({ opacity: 0, x: dir * 8 }),
  animate: { opacity: 1, x: 0 },
  exit: (dir: number) => ({ opacity: 0, x: -dir * 8 }),
};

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

type AuthMode = "signin" | "signup";

export function AuthGate() {
  const [mode, setMode] = useState<AuthMode>("signin");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isSignUp = mode === "signup";
  const direction = isSignUp ? 1 : -1;

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const handleSignIn = async (trimmedEmail: string) => {
    const { error: authError } = await supabase.auth.signInWithPassword({
      email: trimmedEmail,
      password,
    });
    if (authError) {
      setError(authError.message);
      setSubmitting(false);
    }
  };

  const handleSignUp = async (trimmedEmail: string) => {
    const trimmedUsername = username.trim();
    if (!trimmedUsername) {
      setError("Username is required.");
      setSubmitting(false);
      return;
    }

    const { data, error: authError } = await supabase.auth.signUp({
      email: trimmedEmail,
      password,
    });
    if (authError) {
      setError(authError.message);
      setSubmitting(false);
      return;
    }

    if (data.user && data.session) {
      const { error: profileError } = await supabase
        .from("profiles")
        .upsert({ id: data.user.id, email: trimmedEmail, username: trimmedUsername });
      if (profileError) {
        setError(profileError.message);
        setSubmitting(false);
      }
      return;
    }

    setNotice("Account created. Check your email to confirm your account, then sign in.");
    setSubmitting(false);
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);

    const trimmedEmail = email.trim();
    if (isSignUp) {
      await handleSignUp(trimmedEmail);
      return;
    }
    await handleSignIn(trimmedEmail);
  };

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-bg-base text-text-primary">
      <div className="flero-ambient-breathe pointer-events-none absolute -top-24 -right-[6%] h-[560px] w-[620px] rounded-full bg-[radial-gradient(circle,rgba(200,182,146,0.06)_0%,transparent_70%)]" />
      <div
        className="flero-ambient-breathe pointer-events-none absolute -bottom-28 -left-[4%] h-[580px] w-[680px] rounded-full bg-[radial-gradient(circle,rgba(200,182,146,0.055)_0%,transparent_70%)]"
        style={{ animationDelay: "6s" }}
      />

      <header
        className="flero-form-in relative z-10 flex h-20 shrink-0 items-center justify-between border-b border-border-hairline px-8 lg:px-12"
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
            SYNCED WATCH ROOMS
          </span>
        </div>
      </header>

      <main className="relative z-10 flex flex-1 items-center justify-center px-8 py-10 lg:px-14">
        <div className="grid w-full max-w-[1320px] grid-cols-1 items-center gap-12 lg:grid-cols-2 lg:gap-16">
          <LoginArtwork />

          <MotionConfig reducedMotion="user">
            <form
              onSubmit={(e) => void handleSubmit(e)}
              style={{ animationDelay: "60ms" }}
              className="flero-form-in mx-auto flex min-h-[564px] w-full max-w-[420px] flex-col lg:mx-0 lg:mr-20 lg:justify-self-end"
            >
              <div className="min-h-[126px]">
                <AnimatePresence mode="wait" initial={false} custom={direction}>
                  <motion.div
                    key={mode}
                    custom={direction}
                    variants={HEADER_VARIANTS}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    transition={{ duration: 0.16, ease: EASE_OUT }}
                  >
                    <p className="mb-3 font-mono text-xs font-semibold uppercase tracking-[0.22em] text-champagne">
                      {isSignUp ? "CREATE ACCOUNT" : "ROOM ACCESS"}
                    </p>
                    <h1 className="mb-2.5 text-4xl font-bold tracking-tight text-text-primary">
                      {isSignUp ? "Join Flero" : "Welcome Back"}
                    </h1>
                    <p className="mb-6 text-base font-normal text-text-secondary">
                      {isSignUp
                        ? "Create your account to host or join watch rooms."
                        : "Sign in to open your watch rooms and stream live."}
                    </p>
                  </motion.div>
                </AnimatePresence>
              </div>

              <div className="mb-7 grid grid-cols-2 rounded-xl border border-border-hairline bg-bg-surface p-1">
                {(["signin", "signup"] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => switchMode(option)}
                    className={`relative h-9 cursor-pointer rounded-lg text-sm font-medium transition-colors ${
                      mode === option
                        ? "text-bg-base"
                        : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    {mode === option && (
                      <motion.span
                        layoutId="auth-mode-pill"
                        transition={PILL_SPRING}
                        className="absolute inset-0 rounded-lg bg-alabaster"
                      />
                    )}
                    <span className="relative z-10">
                      {option === "signin" ? "Sign In" : "Sign Up"}
                    </span>
                  </button>
                ))}
              </div>

              <div className="flex flex-col">
                <AnimatePresence initial={false}>
                  {isSignUp && (
                    <motion.div
                      key="auth-username-field"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2, ease: EASE_OUT }}
                      className="overflow-hidden"
                    >
                      <div className="pb-5">
                        <label htmlFor="auth-username" className={LABEL_CLASS}>
                          USERNAME
                        </label>
                        <input
                          id="auth-username"
                          type="text"
                          required
                          maxLength={40}
                          autoComplete="username"
                          placeholder="alex"
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          className={INPUT_CLASS}
                        />
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <motion.div layout="position" className="mb-5">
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
                </motion.div>

                <motion.div layout="position">
                  <label htmlFor="auth-password" className={LABEL_CLASS}>
                    PASSWORD
                  </label>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={isSignUp ? 6 : undefined}
                      autoComplete={isSignUp ? "new-password" : "current-password"}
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
                </motion.div>
              </div>

              {error && (
                <p key={error} className="flero-shake mt-4 text-xs text-live">
                  {error}
                </p>
              )}

              {notice && <p className="mt-4 text-xs text-champagne">{notice}</p>}

              <motion.div
                layout="position"
                transition={{ duration: 0.2, ease: EASE_OUT }}
                className="mt-6"
              >
                <button
                  type="submit"
                  disabled={submitting}
                  className="flero-btn-sheen h-[52px] w-full cursor-pointer rounded-xl bg-alabaster text-base font-semibold text-bg-base transition-all duration-200 hover:bg-alabaster-hover active:scale-[0.985] disabled:opacity-50"
                >
                  {submitting
                    ? isSignUp
                      ? "Creating account..."
                      : "Signing in..."
                    : isSignUp
                      ? "Create Account"
                      : "Sign In"}
                </button>
              </motion.div>
            </form>
          </MotionConfig>
        </div>
      </main>
    </div>
  );
}
