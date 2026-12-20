interface FleroLogoProps {
  showWordmark?: boolean;
  className?: string;
}

export function FleroLogo({ showWordmark = true, className = "" }: FleroLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-hairline bg-bg-elevated text-alabaster">
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path d="M3 2.5H13V5H5.75V7.25H11V9.75H5.75V13.5H3V2.5Z" fill="currentColor" />
        </svg>
      </span>
      {showWordmark && (
        <span className="text-base font-semibold tracking-tight text-text-primary">
          Flero
        </span>
      )}
    </span>
  );
}
