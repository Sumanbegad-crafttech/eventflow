export type EventHeaderTheme =
  | "wedding"
  | "birthday"
  | "anniversary"
  | "corporate"
  | "default";

export function EventHeaderArt({ theme }: { theme: EventHeaderTheme }) {
  if (theme === "default") {
    return null;
  }

  return (
    <div className="ef-event-hero-art" aria-hidden="true">
      {theme === "birthday" ? (
        <svg viewBox="0 0 260 120" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false">
          {/* Confetti dots */}
          <circle cx="28" cy="24" r="2.5" fill="currentColor" stroke="none" />
          <circle cx="62" cy="14" r="2" fill="currentColor" stroke="none" />
          <circle cx="118" cy="18" r="2.5" fill="currentColor" stroke="none" />
          <circle cx="174" cy="14" r="2" fill="currentColor" stroke="none" />
          <circle cx="236" cy="26" r="2.5" fill="currentColor" stroke="none" />
          <circle cx="44" cy="78" r="2" fill="currentColor" stroke="none" />
          <circle cx="196" cy="92" r="2.5" fill="currentColor" stroke="none" />
          {/* Balloons */}
          <ellipse cx="48" cy="40" rx="12" ry="15" />
          <path d="M48 55c-2 10 2 18 0 28" />
          <ellipse cx="78" cy="52" rx="10" ry="13" />
          <path d="M78 65c2 8-2 16 1 24" />
          <ellipse cx="222" cy="46" rx="13" ry="16" />
          <path d="M222 62c-3 12 3 22 0 34" />
          {/* Cake */}
          <rect x="122" y="64" width="64" height="36" rx="5" />
          <path d="M122 78c8 7 16 0 24 0s16 7 24 0 10-2 16 0" />
          <path d="M114 100h80" />
          {/* Candles & flames */}
          <line x1="138" y1="64" x2="138" y2="50" />
          <line x1="154" y1="64" x2="154" y2="46" />
          <line x1="170" y1="64" x2="170" y2="50" />
          <path d="M138 42c-3 3-3 6 0 7 3-1 3-4 0-7z" fill="currentColor" stroke="none" />
          <path d="M154 38c-3 3-3 6 0 7 3-1 3-4 0-7z" fill="currentColor" stroke="none" />
          <path d="M170 42c-3 3-3 6 0 7 3-1 3-4 0-7z" fill="currentColor" stroke="none" />
        </svg>
      ) : null}

      {theme === "wedding" ? (
        <svg viewBox="0 0 260 120" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" focusable="false">
          {/* Floral swirls */}
          <path d="M22 92c18-16 32 8 50-8" />
          <path d="M188 86c16 14 34-12 52 4" />
          <circle cx="34" cy="78" r="3" fill="currentColor" stroke="none" />
          <circle cx="226" cy="76" r="3" fill="currentColor" stroke="none" />
          {/* Interlocked rings */}
          <circle cx="116" cy="64" r="24" />
          <circle cx="146" cy="64" r="24" />
          {/* Small diamond */}
          <path d="M116 34l-5-7h10l-5 7z" fill="currentColor" stroke="none" />
          {/* Hearts */}
          <path d="M84 34c-3-6-12-5-12 2 0 5 12 12 12 12s12-7 12-12c0-7-9-8-12-2z" />
          <path d="M192 38c-2-5-10-4-10 2 0 4 10 10 10 10s10-6 10-10c0-6-8-7-10-2z" />
          <circle cx="131" cy="20" r="2" fill="currentColor" stroke="none" />
          <circle cx="164" cy="28" r="2" fill="currentColor" stroke="none" />
        </svg>
      ) : null}

      {theme === "anniversary" ? (
        <svg viewBox="0 0 260 120" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false">
          {/* Champagne glasses */}
          <g transform="rotate(-14 114 68)">
            <path d="M104 34h20l-4 28c-1 5-4 8-6 8s-5-3-6-8l-4-28z" />
            <line x1="114" y1="70" x2="114" y2="96" />
            <line x1="104" y1="96" x2="124" y2="96" />
          </g>
          <g transform="rotate(14 152 68)">
            <path d="M142 34h20l-4 28c-1 5-4 8-6 8s-5-3-6-8l-4-28z" />
            <line x1="152" y1="70" x2="152" y2="96" />
            <line x1="142" y1="96" x2="162" y2="96" />
          </g>
          {/* Hearts */}
          <path d="M72 48c-3-6-11-5-11 2 0 4 11 11 11 11s11-7 11-11c0-7-8-8-11-2z" />
          <path d="M206 54c-3-5-10-4-10 2 0 4 10 10 10 10s10-6 10-10c0-6-7-7-10-2z" />
          {/* Sparkles */}
          <path d="M133 14v12M127 20h12" />
          <path d="M188 22v10M183 27h10" />
          <path d="M90 22v8M86 26h8" />
          <circle cx="48" cy="84" r="2.2" fill="currentColor" stroke="none" />
          <circle cx="228" cy="82" r="2.2" fill="currentColor" stroke="none" />
        </svg>
      ) : null}

      {theme === "corporate" ? (
        <svg viewBox="0 0 260 120" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" focusable="false">
          {/* Geometric lines */}
          <path d="M18 98l48-48 34 26 52-46 40 24 44-34" />
          <path d="M14 28h72M18 42h44" opacity="0.65" />
          {/* Nodes */}
          <circle cx="66" cy="50" r="3" fill="currentColor" stroke="none" />
          <circle cx="100" cy="76" r="3" fill="currentColor" stroke="none" />
          <circle cx="152" cy="30" r="3" fill="currentColor" stroke="none" />
          <circle cx="192" cy="54" r="3" fill="currentColor" stroke="none" />
          {/* Bar chart shapes */}
          <rect x="130" y="74" width="16" height="28" rx="2" fill="currentColor" fillOpacity="0.32" />
          <rect x="156" y="60" width="16" height="42" rx="2" fill="currentColor" fillOpacity="0.32" />
          <rect x="182" y="46" width="16" height="56" rx="2" fill="currentColor" fillOpacity="0.32" />
          <rect x="208" y="34" width="16" height="68" rx="2" fill="currentColor" fillOpacity="0.32" />
          <line x1="120" y1="102" x2="236" y2="102" />
        </svg>
      ) : null}
    </div>
  );
}
