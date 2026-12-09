// The Emulator Console mark: a console prompt inside a replay arrow (the console, and restart recovery).
// Keep it in step with public/favicon.svg and docs/assets/logo.svg.
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <rect width="32" height="32" rx="7" className="fill-primary" />
      <g fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M23.6 11.2A9 9 0 1 0 25 16" />
        <path d="M24.2 6.6v5.2h-5.2" />
        <path d="M13.2 12.8l3.6 3.2-3.6 3.2" />
        <path d="M18.4 19.4h2.6" />
      </g>
    </svg>
  );
}
