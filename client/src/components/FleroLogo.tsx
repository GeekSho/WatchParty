interface FleroLogoProps {
  showWordmark?: boolean;
  className?: string;
}

export function FleroLogo({ showWordmark = true, className = "" }: FleroLogoProps) {
  return (
    <span className={`inline-flex items-center gap-3 select-none ${className}`}>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border-hairline bg-bg-elevated text-alabaster">
        <svg
          width="20"
          height="20"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path d="M3 2.5H13V5H5.75V7.25H11V9.75H5.75V13.5H3V2.5Z" fill="currentColor" />
        </svg>
      </span>
      {showWordmark && (
        <span className="text-xl font-bold tracking-tight text-text-primary">
          Flero
        </span>
      )}
    </span>
  );
}
