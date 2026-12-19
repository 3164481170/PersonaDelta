// The ridges share a horizon so the scene can crop from the left on narrow screens.
export function Landscape() {
  return (
    <svg
      className="landscape"
      viewBox="0 0 900 300"
      aria-hidden="true"
      preserveAspectRatio="xMaxYMid slice"
    >
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#d5e9e6" />
          <stop offset=".65" stopColor="#fff1d7" />
          <stop offset="1" stopColor="#d0dfd4" />
        </linearGradient>
        <linearGradient id="water" x2="0" y2="1">
          <stop stopColor="#f9efd7" />
          <stop offset="1" stopColor="#8abeb5" />
        </linearGradient>
        <linearGradient id="fade">
          <stop stopColor="#e4efea" />
          <stop offset=".44" stopColor="#e4efea" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="peak" x2="0" y2="1">
          <stop stopColor="#83b8b1" />
          <stop offset="1" stopColor="#bed6c8" />
        </linearGradient>
        <linearGradient id="pine" x2=".6" y2="1">
          <stop stopColor="#3c7977" />
          <stop offset="1" stopColor="#164e50" />
        </linearGradient>
        <path
          id="tree"
          d="M0 0l-3 11 1.8-.7-4 10 2.8-1-5 12 4-1-5 10H9L4 30l4 1-5-12 3 1-4.5-10L3 11Z"
        />
        <path
          id="bird"
          d="M0 0q7-1 11 6Q15-4 27-5 16-1 12 9 8 3 0 0"
          fill="#2a5c58"
        />
        <filter id="paper">
          <feTurbulence
            type="fractalNoise"
            baseFrequency=".57"
            numOctaves="3"
            stitchTiles="stitch"
          />
        </filter>
      </defs>
      <path fill="url(#sky)" d="M0 0h900v300H0z" />
      <circle cx="615" cy="97" r="47" fill="#f8b67e" />
      <g fill="#fff8e6" opacity=".7">
        <path d="M424 88q60-4 102-2l130 4-85 1Z" />
        <path d="M564 113q118-5 144-1l73 1-163 3Z" />
      </g>
      <path
        fill="#c0d5c9"
        d="M100 128L295 96 335 80 365 84 395 76 440 103 466 108 531 139 556 137 602 153 677 116 736 100 795 76 900 91V231H100Z"
      />
      <path
        fill="url(#peak)"
        d="M45 70L177 46 234 75 269 94 295 90 332 110 385 124 448 149 514 159 558 181 637 158 688 134 729 121 740 106 779 92 806 76 820 77 900 36V222H45Z"
      />
      <path
        fill="#74a9a3"
        d="M348 205L446 197 520 180 552 180 606 168 659 157 707 137 729 138 795 111 825 95 853 85 900 55V228H350Z"
      />
      <path
        fill="#5f9895"
        d="M70 84L240 120 318 129 356 147 436 159 478 179 543 189 612 210H70Z"
      />
      <path
        fill="#468582"
        d="M470 218L551 204 589 190 639 185 686 163 714 160 754 145 802 145 900 96V225Z"
      />
      <path fill="url(#water)" d="M0 206h900v94H0z" />
      <g fill="#fff5d9" opacity=".9">
        {Array.from({ length: 30 }, (_, i) => (
          <ellipse
            key={i}
            cx={610 + Math.sin(i * 4) * 37}
            cy={209 + i * 3}
            rx={Math.abs(Math.sin(i * 2)) * 48 + 4}
            ry={i % 3 === 0 ? 1.5 : 0.6}
          />
        ))}
      </g>
      <path
        fill="#377673"
        d="M0 96L169 123 232 151 295 160 348 181 410 193 463 216 521 224H0Z"
      />
      <path
        fill="#245d5b"
        d="M900 108L851 122 797 162 748 175 702 206 641 217 602 228 900 234Z"
      />
      <g fill="#255e5d">
        {Array.from({ length: 58 }, (_, i) => (
          <use
            key={i}
            href="#tree"
            transform={`translate(${704 + i * 3.6} ${204 - i * 1.66}) scale(${0.2 + Math.sin(i * 7) ** 2 * 0.68}) translate(0 -37)`}
          />
        ))}
      </g>
      <path
        fill="url(#pine)"
        d="M900 161L835 194 797 235 766 245 751 255 699 269 665 283 565 300H900Z"
      />
      <g fill="#164e50">
        {Array.from({ length: 38 }, (_, i) => (
          <use
            key={i}
            href="#tree"
            transform={`translate(${700 + i * 5.7} ${275 - i * 2.35}) scale(${0.3 + i * 0.025 + Math.sin(i * 8) ** 4 * i * 0.058}) translate(0 -35)`}
          />
        ))}
      </g>
      <path
        fill="#558e86"
        d="M0 187L242 202 287 221 369 232 410 257 490 268 518 284 539 300H0Z"
      />
      <g fill="#194c4f">
        <path d="M448 245q34 3 60-1l-10 6h-41Z" />
        <circle cx="482" cy="231" r="3" />
        <path d="M477 244l2-10h5l3 10Zm-3-16 24 28-22-29Z" />
        <path d="M453 254l55-1-23 2Z" opacity=".55" />
      </g>
      <use href="#bird" x="455" y="60" />
      <use href="#bird" transform="translate(493 45) scale(.7)" />
      <use href="#bird" transform="translate(506 70) scale(.46)" />
      <path d="M0 0h900v300H0z" fill="url(#fade)" />
      <path
        d="M0 0h900v300H0z"
        filter="url(#paper)"
        opacity=".13"
        style={{ mixBlendMode: "multiply" }}
      />
    </svg>
  );
}
