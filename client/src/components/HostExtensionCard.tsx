const RELEASES_URL = "https://github.com/GeekSho/WatchParty/releases/latest";
const SOURCE_URL = "https://github.com/GeekSho/WatchParty";

export function HostExtensionCard() {
  return (
    <div className="w-full max-w-md rounded-2xl border border-[#27272c] bg-[#121215] p-6 text-left">
      <h2 className="text-lg font-semibold tracking-[-0.02em] text-text-primary">
        Host Extension Required
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-text-secondary">
        Browsers block websites from streaming and remote-controlling other tabs directly. Only the
        host needs this lightweight, open-source extension. Viewers watch in the browser with
        nothing to install.
      </p>
      <p className="mt-3 text-xs leading-relaxed text-text-muted">
        Only accesses the single tab you explicitly share. Revoke anytime in one click.
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-4">
        <a
          href={RELEASES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-10 items-center justify-center rounded-xl bg-white px-5 text-sm font-semibold text-black transition-colors hover:bg-neutral-200"
        >
          Download Extension
        </a>
        <a
          href={SOURCE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs font-medium text-text-secondary transition-colors hover:text-text-primary"
        >
          View Source on GitHub
        </a>
      </div>
    </div>
  );
}
