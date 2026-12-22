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

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex shrink-0 items-center justify-center gap-2 border-b border-border-hairline bg-[#111110] px-4 py-1.5 text-xs text-text-secondary"
    >
      <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" aria-hidden="true" />
      <span>
        Waking up server... ({elapsedSec}s) - free tier cold starts take up to 50s
      </span>
    </div>
  );
}
