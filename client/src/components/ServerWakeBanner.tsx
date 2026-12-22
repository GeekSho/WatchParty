import { useEffect, useState } from "react";

interface ServerWakeBannerProps {
  isConnected: boolean;
  isAuthenticated: boolean;
}

export function ServerWakeBanner({ isConnected, isAuthenticated }: ServerWakeBannerProps) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (isConnected || !isAuthenticated) {
      setElapsedSec(0);
      return;
    }

    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);

    return () => window.clearInterval(timer);
  }, [isConnected, isAuthenticated]);

  if (isConnected || !isAuthenticated || elapsedSec < 4) return null;

  const remainingSec = Math.max(0, 50 - elapsedSec);

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex shrink-0 items-center justify-center gap-2 border-b border-border-hairline bg-[#111110] px-4 py-1.5 font-sans text-xs text-text-secondary"
    >
      <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" aria-hidden="true" />
      <span>
        {remainingSec > 0 ? (
          <>
            Waking up server... (<span className="tabular-nums">{remainingSec}s</span>)
          </>
        ) : (
          "Waking up server... Almost ready"
        )}
      </span>
    </div>
  );
}
