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
        <>
          <svg
            className="ef-art-top-strip"
            viewBox="0 0 600 28"
            fill="none"
            preserveAspectRatio="xMidYMin slice"
            focusable="false"
          >
            <path
              d="M0 4 Q75 18 150 4 T300 4 T450 4 T600 4"
              stroke="rgba(255,255,255,0.4)"
              strokeWidth="1.4"
            />
            <polygon points="34,7 50,10 40,22" fill="#f472b6" opacity="0.72" />
            <polygon points="74,10 90,9 84,22" fill="#facc15" opacity="0.75" />
            <polygon points="116,8 132,5 128,19" fill="#38bdf8" opacity="0.72" />
            <polygon points="178,7 194,10 184,22" fill="#4ade80" opacity="0.72" />
            <polygon points="222,10 238,8 232,22" fill="#f472b6" opacity="0.72" />
            <polygon points="264,7 280,5 276,19" fill="#facc15" opacity="0.75" />
            <polygon points="326,7 342,10 332,22" fill="#38bdf8" opacity="0.72" />
            <polygon points="368,10 384,9 378,22" fill="#4ade80" opacity="0.72" />
            <polygon points="410,8 426,5 422,19" fill="#f472b6" opacity="0.72" />
            <polygon points="476,7 492,10 482,22" fill="#facc15" opacity="0.75" />
            <polygon points="518,10 534,8 528,22" fill="#38bdf8" opacity="0.72" />
            <polygon points="558,7 574,5 570,19" fill="#4ade80" opacity="0.72" />
          </svg>
          <svg
            className="ef-art-scene"
            viewBox="0 0 280 128"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            focusable="false"
          >
            {/* Confetti */}
            <circle cx="28" cy="34" r="2.8" fill="#facc15" className="ef-art-twinkle" />
            <rect x="68" y="20" width="6" height="3.5" rx="1" transform="rotate(24 68 20)" fill="#f472b6" />
            <circle cx="122" cy="24" r="2.6" fill="#38bdf8" className="ef-art-twinkle-delay" />
            <rect x="174" y="20" width="6" height="3.5" rx="1" transform="rotate(-22 174 20)" fill="#4ade80" />
            <circle cx="236" cy="34" r="2.8" fill="#f472b6" className="ef-art-twinkle" />
            <circle cx="96" cy="96" r="2.5" fill="#4ade80" />
            <rect x="196" y="96" width="6" height="3" rx="1" transform="rotate(18 196 96)" fill="#facc15" />

            {/* Balloons */}
            <g className="ef-art-float">
              <path d="M50 62c-2 11 2 20 0 33" stroke="rgba(255,255,255,0.55)" strokeWidth="1.4" />
              <ellipse cx="50" cy="48" rx="12" ry="15" fill="#f472b6" />
              <ellipse cx="45.5" cy="42.5" rx="3" ry="4.5" fill="rgba(255,255,255,0.35)" />
            </g>
            <g className="ef-art-float-delay">
              <path d="M78 70c2 9-2 16 1 27" stroke="rgba(255,255,255,0.55)" strokeWidth="1.4" />
              <ellipse cx="78" cy="57" rx="10.5" ry="13" fill="#facc15" />
              <ellipse cx="74.5" cy="52" rx="2.5" ry="4" fill="rgba(255,255,255,0.4)" />
            </g>
            <g className="ef-art-float">
              <path d="M210 64c-2 12 2 21 0 33" stroke="rgba(255,255,255,0.55)" strokeWidth="1.4" />
              <ellipse cx="210" cy="49" rx="11.5" ry="14" fill="#38bdf8" />
              <ellipse cx="206" cy="44" rx="2.8" ry="4.2" fill="rgba(255,255,255,0.38)" />
            </g>
            <g className="ef-art-float-delay">
              <path d="M236 74c2 8-2 15 1 23" stroke="rgba(255,255,255,0.55)" strokeWidth="1.4" />
              <ellipse cx="236" cy="62" rx="9" ry="11.5" fill="#4ade80" />
              <ellipse cx="232.5" cy="57.5" rx="2.2" ry="3.5" fill="rgba(255,255,255,0.38)" />
            </g>

            {/* Cake */}
            <rect x="112" y="70" width="68" height="38" rx="6" fill="#fde68a" />
            <path d="M112 76a6 6 0 0 1 6-6h56a6 6 0 0 1 6 6v12c-8 6-13-3-21 2s-13 5-20 0-16 6-27-2V76z" fill="#f472b6" />
            <line x1="104" y1="108" x2="188" y2="108" stroke="rgba(255,255,255,0.75)" strokeWidth="3" />

            {/* Candles & yellow flames */}
            <rect x="127" y="54" width="5" height="16" rx="2" fill="#38bdf8" />
            <rect x="143.5" y="50" width="5" height="20" rx="2" fill="#ffffff" />
            <rect x="160" y="54" width="5" height="16" rx="2" fill="#4ade80" />
            <path className="ef-art-twinkle" d="M129.5 43c-4 4-4 8 0 10 4-2 4-6 0-10z" fill="#facc15" />
            <path className="ef-art-twinkle-delay" d="M146 39c-4 4-4 8 0 10 4-2 4-6 0-10z" fill="#facc15" />
            <path className="ef-art-twinkle" d="M162.5 43c-4 4-4 8 0 10 4-2 4-6 0-10z" fill="#facc15" />
          </svg>
        </>
      ) : null}

      {theme === "wedding" ? (
        <svg
          className="ef-art-scene"
          viewBox="0 0 280 128"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
          focusable="false"
        >
          {/* White floral swirls */}
          <path d="M18 98c22-18 40 10 62-10" stroke="rgba(255,255,255,0.55)" strokeWidth="2.2" />
          <path d="M200 94c20 14 40-14 62 4" stroke="rgba(255,255,255,0.55)" strokeWidth="2.2" />
          <circle cx="28" cy="84" r="3.5" fill="rgba(255,255,255,0.65)" />
          <circle cx="250" cy="82" r="3.5" fill="rgba(255,255,255,0.65)" />
          <circle cx="52" cy="96" r="2.6" fill="#fbcfe8" />
          <circle cx="228" cy="96" r="2.6" fill="#fbcfe8" />

          {/* Gold interlocked rings */}
          <circle cx="122" cy="68" r="26" stroke="#fbbf24" strokeWidth="6" />
          <circle cx="158" cy="68" r="26" stroke="#fde047" strokeWidth="6" />
          {/* Re-draw front overlap arc for true interlock */}
          <path d="M140 50a26 26 0 0 1 8 18" stroke="#fbbf24" strokeWidth="6" />
          {/* Diamond */}
          <polygon points="122,38 114,27 122,22 130,27" fill="#e0f2fe" stroke="#ffffff" strokeWidth="1.2" />

          {/* Soft pink hearts */}
          <path className="ef-art-float" d="M78 38c-4-8-15-6-15 3 0 6 15 15 15 15s15-9 15-15c0-9-11-11-15-3z" fill="#f9a8d4" />
          <path className="ef-art-float-delay" d="M208 42c-3-6-12-5-12 2 0 5 12 12 12 12s12-7 12-12c0-7-9-8-12-2z" fill="#fbcfe8" />

          {/* Sparkles */}
          <path className="ef-art-twinkle" d="M158 18v12M152 24h12" stroke="#fef08a" strokeWidth="2.2" />
          <path className="ef-art-twinkle-delay" d="M98 22v8M94 26h8" stroke="#ffffff" strokeWidth="1.8" />
          <path className="ef-art-twinkle" d="M238 26v10M233 31h10" stroke="#fef08a" strokeWidth="2" />
        </svg>
      ) : null}

      {theme === "anniversary" ? (
        <svg
          className="ef-art-scene"
          viewBox="0 0 280 128"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
          focusable="false"
        >
          {/* Gold champagne glasses */}
          <g transform="rotate(-14 120 72)">
            <path d="M108 32h24l-5 32c-1 6-4 9-7 9s-6-3-7-9l-5-32z" fill="rgba(251,191,36,0.38)" stroke="#fbbf24" strokeWidth="2.4" />
            <path d="M111 46h18l-3 17c-1 4-3 6-6 6s-5-2-6-6l-3-17z" fill="#fde047" opacity="0.82" />
            <line x1="120" y1="73" x2="120" y2="104" stroke="#fbbf24" strokeWidth="2.6" />
            <line x1="108" y1="104" x2="132" y2="104" stroke="#fbbf24" strokeWidth="3" />
          </g>
          <g transform="rotate(14 162 72)">
            <path d="M150 32h24l-5 32c-1 6-4 9-7 9s-6-3-7-9l-5-32z" fill="rgba(251,191,36,0.38)" stroke="#fde047" strokeWidth="2.4" />
            <path d="M153 46h18l-3 17c-1 4-3 6-6 6s-5-2-6-6l-3-17z" fill="#fbbf24" opacity="0.82" />
            <line x1="162" y1="73" x2="162" y2="104" stroke="#fde047" strokeWidth="2.6" />
            <line x1="150" y1="104" x2="174" y2="104" stroke="#fde047" strokeWidth="3" />
          </g>

          {/* Champagne bubbles */}
          <circle cx="136" cy="30" r="2.6" fill="#fef08a" className="ef-art-float" />
          <circle cx="145" cy="20" r="3.2" fill="#fde047" className="ef-art-float-delay" />
          <circle cx="152" cy="32" r="2" fill="#ffffff" className="ef-art-float" />

          {/* Hearts */}
          <path className="ef-art-float" d="M68 50c-4-8-14-6-14 3 0 6 14 14 14 14s14-8 14-14c0-9-10-11-14-3z" fill="#f472b6" />
          <path className="ef-art-float-delay" d="M220 56c-3-6-12-5-12 2 0 5 12 12 12 12s12-7 12-12c0-7-9-8-12-2z" fill="#fbcfe8" />

          {/* Sparkles */}
          <path className="ef-art-twinkle" d="M141 10v10M136 15h10" stroke="#fef08a" strokeWidth="2.2" />
          <path className="ef-art-twinkle-delay" d="M200 22v12M194 28h12" stroke="#ffffff" strokeWidth="2" />
          <path className="ef-art-twinkle" d="M84 22v10M79 27h10" stroke="#fef08a" strokeWidth="2" />
          <circle cx="42" cy="92" r="2.6" fill="#fbcfe8" />
          <circle cx="248" cy="90" r="2.8" fill="#fef08a" />
        </svg>
      ) : null}

      {theme === "corporate" ? (
        <svg
          className="ef-art-scene"
          viewBox="0 0 280 128"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
          focusable="false"
        >
          {/* Subtle grid */}
          <g stroke="rgba(148,163,184,0.38)" strokeWidth="1">
            <line x1="24" y1="28" x2="256" y2="28" />
            <line x1="24" y1="54" x2="256" y2="54" />
            <line x1="24" y1="80" x2="256" y2="80" />
            <line x1="24" y1="106" x2="256" y2="106" />
          </g>

          {/* Light blue bar chart */}
          <rect x="64" y="80" width="22" height="26" rx="3" fill="#38bdf8" opacity="0.52" />
          <rect x="100" y="66" width="22" height="40" rx="3" fill="#60a5fa" opacity="0.6" />
          <rect x="136" y="54" width="22" height="52" rx="3" fill="#38bdf8" opacity="0.68" />
          <rect x="172" y="40" width="22" height="66" rx="3" fill="#7dd3fc" opacity="0.74" />
          <rect x="208" y="26" width="22" height="80" rx="3" fill="#93c5fd" opacity="0.82" />

          {/* Rising line arrow */}
          <path d="M40 88 L75 68 L111 72 L147 46 L183 36 L226 16" stroke="#bae6fd" strokeWidth="3" />
          <polyline points="214,14 227,15 222,27" stroke="#bae6fd" strokeWidth="3" />

          {/* Nodes */}
          <circle cx="75" cy="68" r="4" fill="#e0f2fe" className="ef-art-twinkle" />
          <circle cx="111" cy="72" r="4" fill="#e0f2fe" />
          <circle cx="147" cy="46" r="4" fill="#e0f2fe" className="ef-art-twinkle-delay" />
          <circle cx="183" cy="36" r="4" fill="#e0f2fe" />
          <circle cx="226" cy="16" r="4.5" fill="#ffffff" className="ef-art-twinkle" />
        </svg>
      ) : null}
    </div>
  );
}
