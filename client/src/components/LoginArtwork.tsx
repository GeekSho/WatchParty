const INK_LIGHT = "#e6dac1";
const INK_MID = "#c8b692";
const INK_BG = "#0c0c0e";

const BADGE_CLASS =
  "block w-fit whitespace-nowrap rounded-md border border-[#e6dac1]/45 bg-[#161513]/90 px-3.5 py-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.15em] text-[#e6dac1] transition-colors duration-200 hover:border-[#e6dac1]/80 hover:bg-champagne/15";

const HAND_FONT = {
  fontFamily: "var(--font-hand)",
} as const;

interface Point {
  x: number;
  y: number;
}

interface RibbonSample {
  x: number;
  y: number;
  /** Signed half-width perpendicular to path tangent; sign flip creates a 3D twist fold. */
  hw: number;
}

interface PopcornPuff {
  x: number;
  y: number;
  r: number;
  rot?: number;
}

const fmt = (n: number): string => n.toFixed(1);

function unitNormal(a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: -dy / len, y: dx / len };
}

function cubicBezier(
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
  t: number,
): Point {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  return {
    x: uu * u * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + tt * t * p3.x,
    y: uu * u * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + tt * t * p3.y,
  };
}

function sampleCubicRibbon(
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
  steps: number,
  halfWidthAt: (t: number) => number,
): RibbonSample[] {
  const out: RibbonSample[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const pt = cubicBezier(p0, p1, p2, p3, t);
    out.push({ x: pt.x, y: pt.y, hw: halfWidthAt(t) });
  }
  return out;
}

function buildRibbonPaths(samples: RibbonSample[]) {
  const top: Point[] = [];
  const bot: Point[] = [];

  for (let i = 0; i < samples.length; i++) {
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(samples.length - 1, i + 1)];
    const n = unitNormal(prev, next);
    top.push({
      x: samples[i].x + n.x * samples[i].hw,
      y: samples[i].y + n.y * samples[i].hw,
    });
    bot.push({
      x: samples[i].x - n.x * samples[i].hw,
      y: samples[i].y - n.y * samples[i].hw,
    });
  }

  const line = (pts: Point[]) =>
    pts
      .map((p, i) => `${i === 0 ? "M" : "L"}${fmt(p.x)} ${fmt(p.y)}`)
      .join(" ");

  const fillD = `${line(top)} ${[...bot]
    .reverse()
    .map((p) => `L${fmt(p.x)} ${fmt(p.y)}`)
    .join(" ")} Z`;

  const frames: string[] = [];
  const sprockets: string[] = [];

  for (let i = 0; i < samples.length - 1; i++) {
    const s0 = samples[i];
    const s1 = samples[i + 1];
    const absW = Math.min(Math.abs(s0.hw), Math.abs(s1.hw));
    if (absW < 2.2) continue;

    if (i % 3 === 0) {
      frames.push(
        `M${fmt(top[i].x)} ${fmt(top[i].y)} L${fmt(bot[i].x)} ${fmt(bot[i].y)}`,
      );
    }

    const n = unitNormal(s0, s1);
    const off = ((s0.hw + s1.hw) / 2) * 0.74;
    const ax = s0.x + (s1.x - s0.x) * 0.25;
    const ay = s0.y + (s1.y - s0.y) * 0.25;
    const bx = s0.x + (s1.x - s0.x) * 0.78;
    const by = s0.y + (s1.y - s0.y) * 0.78;
    sprockets.push(
      `M${fmt(ax + n.x * off)} ${fmt(ay + n.y * off)} L${fmt(bx + n.x * off)} ${fmt(by + n.y * off)}`,
      `M${fmt(ax - n.x * off)} ${fmt(ay - n.y * off)} L${fmt(bx - n.x * off)} ${fmt(by - n.y * off)}`,
    );
  }

  return {
    fillD,
    edgeTopD: line(top),
    edgeBotD: line(bot),
    framesD: frames.join(" "),
    sprocketsD: sprockets.join(" "),
  };
}

/** Generate diagonal parallel hatch segments strictly clipped inside a slanted/tapered quad. */
function hatchQuad(
  yTopFn: (t: number) => number,
  yBotFn: (t: number) => number,
  topX: (t: number) => number,
  botX: (t: number) => number,
  t0: number,
  t1: number,
  spacing: number,
  slope: number,
  clampX?: [number, number],
): string {
  const segs: string[] = [];
  const yLo = Math.min(yTopFn(t0), yTopFn(t1));
  const yHi = Math.max(yBotFn(t0), yBotFn(t1));
  const h = yHi - yLo;
  const xMin = Math.min(topX(t0), botX(t0)) - h * Math.abs(slope);
  const xMax = Math.max(topX(t1), botX(t1)) + h * Math.abs(slope);

  const bound = (y: number, t: number): number => {
    const yt = yTopFn(t);
    const yb = yBotFn(t);
    const k = (y - yt) / (yb - yt || 1);
    const raw = topX(t) + (botX(t) - topX(t)) * k;
    return clampX ? Math.max(clampX[0], Math.min(clampX[1], raw)) : raw;
  };

  for (let c = xMin; c <= xMax; c += spacing) {
    let minY = yHi;
    let maxY = yLo;
    for (let s = 0; s <= 48; s++) {
      const y = yLo + (h * s) / 48;
      const x = c + (y - yLo) * slope;
      const left = bound(y, t0);
      const right = bound(y, t1);
      const tApprox = (x - left) / (right - left || 1);
      const tClamped = Math.max(0, Math.min(1, tApprox));
      const tCur = t0 + (t1 - t0) * tClamped;
      if (
        x >= left + 0.8 &&
        x <= right - 0.8 &&
        y >= yTopFn(tCur) + 0.6 &&
        y <= yBotFn(tCur) - 0.6
      ) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (maxY - minY > 2.2) {
      segs.push(
        `M${fmt(c + (minY - yLo) * slope)} ${fmt(minY)} L${fmt(c + (maxY - yLo) * slope)} ${fmt(maxY)}`,
      );
    }
  }
  return segs.join(" ");
}

function buildHatchLines(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  count: number,
  dx: number,
  dy: number,
): string {
  const segs: string[] = [];
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const sx = x0 + (x1 - x0) * t;
    const sy = y0 + (y1 - y0) * t;
    segs.push(`M${fmt(sx)} ${fmt(sy)} L${fmt(sx + dx)} ${fmt(sy + dy)}`);
  }
  return segs.join(" ");
}

function popcornPuffPath(r: number): string {
  const k = r;
  return [
    `M${fmt(-0.9 * k)} ${fmt(0.1 * k)}`,
    `C${fmt(-1.16 * k)} ${fmt(-0.56 * k)}, ${fmt(-0.56 * k)} ${fmt(-1.08 * k)}, ${fmt(-0.08 * k)} ${fmt(-0.78 * k)}`,
    `C${fmt(0.32 * k)} ${fmt(-1.18 * k)}, ${fmt(1.06 * k)} ${fmt(-0.84 * k)}, ${fmt(0.88 * k)} ${fmt(-0.18 * k)}`,
    `C${fmt(1.22 * k)} ${fmt(0.36 * k)}, ${fmt(0.68 * k)} ${fmt(0.96 * k)}, ${fmt(0.12 * k)} ${fmt(0.76 * k)}`,
    `C${fmt(-0.36 * k)} ${fmt(1.1 * k)}, ${fmt(-1.1 * k)} ${fmt(0.78 * k)}, ${fmt(-0.9 * k)} ${fmt(0.1 * k)} Z`,
  ].join(" ");
}

function ticketPath(w: number, h: number, notch: number): string {
  const hw = w / 2;
  const hh = h / 2;
  return [
    `M${-hw} ${-hh} H${hw}`,
    `V${-notch} A${notch} ${notch} 0 0 0 ${hw} ${notch} V${hh}`,
    `H${-hw} V${notch} A${notch} ${notch} 0 0 0 ${-hw} ${-notch} Z`,
  ].join(" ");
}

function star4Path(cx: number, cy: number, r: number): string {
  const c = r * 0.22;
  return `M${cx} ${cy - r} C${fmt(cx + c)} ${fmt(cy - c)}, ${fmt(cx + c)} ${fmt(cy - c)}, ${cx + r} ${cy} C${fmt(cx + c)} ${fmt(cy + c)}, ${fmt(cx + c)} ${fmt(cy + c)}, ${cx} ${cy + r} C${fmt(cx - c)} ${fmt(cy + c)}, ${fmt(cx - c)} ${fmt(cy + c)}, ${cx - r} ${cy} C${fmt(cx - c)} ${fmt(cy - c)}, ${fmt(cx - c)} ${fmt(cy - c)}, ${cx} ${cy - r} Z`;
}

function FilmReel({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  const holeDist = r * 0.56;
  const holeR = r * 0.225;
  const angles = [-90, -18, 54, 126, 198];

  return (
    <g>
      {/* Back 3D flange depth */}
      <circle
        cx={cx - 4.2}
        cy={cy - 3.2}
        r={r}
        fill={INK_BG}
        stroke={INK_MID}
        strokeWidth="1.55"
        opacity="0.88"
      />
      <path
        d={`M${fmt(cx - 4.2 - r * 0.72)} ${fmt(cy - 3.2 - r * 0.69)} L${fmt(cx - r * 0.72)} ${fmt(cy - r * 0.69)}`}
        stroke={INK_MID}
        strokeWidth="1.2"
      />
      {/* Front rotating reel plate centered on its axle */}
      <g className="flero-reel-spin">
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill={INK_BG}
          stroke={INK_LIGHT}
          strokeWidth="2.35"
        />
        <circle cx={cx} cy={cy} r={r - 5} stroke={INK_MID} strokeWidth="1.35" />
        {/* Radial face ticks */}
        <path
          d={angles
            .map((deg) => {
              const rad = ((deg + 36) * Math.PI) / 180;
              const r1 = r * 0.34;
              const r2 = r * 0.77;
              return `M${fmt(cx + Math.cos(rad) * r1)} ${fmt(cy + Math.sin(rad) * r1)} L${fmt(cx + Math.cos(rad) * r2)} ${fmt(cy + Math.sin(rad) * r2)}`;
            })
            .join(" ")}
          stroke={INK_MID}
          strokeWidth="0.95"
          opacity="0.72"
        />
        {/* 5 circular film cutouts with inner recessed rim */}
        {angles.map((deg) => {
          const rad = (deg * Math.PI) / 180;
          const hx = cx + Math.cos(rad) * holeDist;
          const hy = cy + Math.sin(rad) * holeDist;
          return (
            <g key={deg}>
              <circle
                cx={hx}
                cy={hy}
                r={holeR}
                fill={INK_BG}
                stroke={INK_LIGHT}
                strokeWidth="1.55"
              />
              <path
                d={`M${fmt(hx - holeR * 0.6)} ${fmt(hy + holeR * 0.4)} A${fmt(holeR * 0.85)} ${fmt(holeR * 0.85)} 0 0 1 ${fmt(hx + holeR * 0.4)} ${fmt(hy - holeR * 0.6)}`}
                stroke={INK_MID}
                strokeWidth="0.9"
                opacity="0.78"
              />
            </g>
          );
        })}
        {/* Center spindle hub */}
        <circle
          cx={cx}
          cy={cy}
          r={r * 0.19}
          fill={INK_BG}
          stroke={INK_LIGHT}
          strokeWidth="1.7"
        />
        <circle cx={cx} cy={cy} r={r * 0.08} fill={INK_LIGHT} />
      </g>
    </g>
  );
}

const UPPER_RIBBON = buildRibbonPaths(
  sampleCubicRibbon(
    { x: 244, y: 66 },
    { x: 294, y: 74 },
    { x: 292, y: 122 },
    { x: 248, y: 162 },
    24,
    (t) => Math.cos(t * Math.PI * 0.94) * 10.5,
  ),
);

const LOWER_RIBBON = buildRibbonPaths(
  sampleCubicRibbon(
    { x: 108, y: 374 },
    { x: 146, y: 332 },
    { x: 186, y: 422 },
    { x: 236, y: 368 },
    24,
    (t) => Math.cos(t * Math.PI * 0.95) * 8.8,
  ),
);

const POPCORN_MOUND: PopcornPuff[] = [
  // Back/fill puffs so zero hollow gaps peek through
  { x: -16, y: -28, r: 12, rot: 4 },
  { x: 4, y: -32, r: 12.5, rot: -10 },
  { x: 20, y: -26, r: 11.5, rot: 14 },
  // Outer rim + dome puffs
  { x: -33, y: -18, r: 10.5, rot: -14 },
  { x: -17, y: -20, r: 11, rot: 8 },
  { x: 2, y: -20, r: 11.5, rot: -6 },
  { x: 20, y: -21, r: 11, rot: 16 },
  { x: 35, y: -16, r: 9.8, rot: -8 },
  { x: -27, y: -35, r: 10.5, rot: 12 },
  { x: -10, y: -38, r: 11.5, rot: -10 },
  { x: 10, y: -38, r: 11.2, rot: 22 },
  { x: 27, y: -33, r: 10.2, rot: -15 },
  { x: -18, y: -49, r: 9.8, rot: 5 },
  { x: 1, y: -51, r: 10.8, rot: -12 },
  { x: 19, y: -46, r: 9.6, rot: 18 },
  { x: -31, y: -7, r: 9.8, rot: 6 },
  { x: -12, y: -6, r: 10.2, rot: -8 },
  { x: 9, y: -5, r: 10.5, rot: 14 },
  { x: 28, y: -7, r: 9.8, rot: -12 },
];

const bucketRimY = (t: number) => -10 + Math.sin(t * Math.PI) * 5.2;
const bucketBaseY = (t: number) => 70 + Math.sin(t * Math.PI) * 4.2;

const POPCORN_STRIPES = [0, 2, 4, 6].map((idx) =>
  hatchQuad(
    bucketRimY,
    bucketBaseY,
    (t) => -42 + t * 84,
    (t) => -28 + t * 56,
    idx / 7,
    (idx + 1) / 7,
    4.0,
    0.26,
  ),
);

const CLAPPER_ARM_HATCH = [0, 2, 4].map((idx) =>
  hatchQuad(
    () => 0,
    () => 14,
    (t) => t * 76,
    (t) => t * 76 - 8,
    idx / 5.2 + 0.02,
    (idx + 1) / 5.2,
    3.6,
    -0.57,
    [1, 75],
  ),
);

const CLAPPER_BASE_HATCH = [0, 2, 4].map((idx) =>
  hatchQuad(
    () => 0,
    () => 13,
    (t) => t * 78,
    (t) => t * 78 - 8,
    idx / 5.2 + 0.02,
    (idx + 1) / 5.2,
    3.6,
    -0.57,
    [1, 77],
  ),
);

export function LoginArtwork() {
  return (
    <div
      className="flero-enter-fade relative mx-auto hidden w-full max-w-[560px] select-none sm:block aspect-[56/48]"
      style={{ animationDelay: "80ms" }}
      aria-hidden="true"
    >
      <div className="pointer-events-none absolute left-[10%] top-[18%] h-[68%] w-[72%] rounded-full bg-[radial-gradient(circle,rgba(200,182,146,0.09)_0%,transparent_70%)]" />

      <svg
        viewBox="0 0 560 480"
        fill="none"
        className="h-full w-full"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <defs>
          <filter
            id="flero-ink-rough"
            x="-5%"
            y="-5%"
            width="110%"
            height="110%"
          >
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.032"
              numOctaves="2"
              seed="7"
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="1.25"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>

        <g filter="url(#flero-ink-rough)">
          {/* Upper flowing 3D filmstrip ribbon */}
          <g id="filmstrip-upper">
            <path d={UPPER_RIBBON.fillD} fill={INK_BG} />
            <path
              d={UPPER_RIBBON.framesD}
              stroke={INK_MID}
              strokeWidth="1.15"
              opacity="0.82"
            />
            <path
              d={UPPER_RIBBON.sprocketsD}
              stroke={INK_LIGHT}
              strokeWidth="1.4"
              opacity="0.92"
            />
            <path
              d={UPPER_RIBBON.edgeTopD}
              stroke={INK_LIGHT}
              strokeWidth="2.05"
            />
            <path
              d={UPPER_RIBBON.edgeBotD}
              stroke={INK_LIGHT}
              strokeWidth="2.05"
            />
          </g>

          {/* Lower curving 3D filmstrip tail */}
          <g id="filmstrip-lower" className="flero-ribbon-sway">
            <path d={LOWER_RIBBON.fillD} fill={INK_BG} />
            <path
              d={LOWER_RIBBON.framesD}
              stroke={INK_MID}
              strokeWidth="1.1"
              opacity="0.8"
            />
            <path
              d={LOWER_RIBBON.sprocketsD}
              stroke={INK_LIGHT}
              strokeWidth="1.35"
              opacity="0.9"
            />
            <path
              d={LOWER_RIBBON.edgeTopD}
              stroke={INK_LIGHT}
              strokeWidth="2.0"
            />
            <path
              d={LOWER_RIBBON.edgeBotD}
              stroke={INK_LIGHT}
              strokeWidth="2.0"
            />
          </g>

          {/* Vintage 3D Film Projector */}
          <g id="projector" transform="translate(222 230) rotate(-11)">
            {/* Back reel support brackets */}
            <path
              d="M-36 4 L-40 -14 M-18 4 L-14 -12 M10 4 L12 -10 M28 4 L34 -12"
              stroke={INK_LIGHT}
              strokeWidth="2.0"
            />

            {/* Top overlapping 3D reels */}
            <FilmReel cx={-42} cy={-36} r={35} />
            <FilmReel cx={27} cy={-40} r={39} />
            {/* Feed film arc bridging reels */}
            <path
              d="M-24 -68 Q-6 -80 12 -74"
              stroke={INK_LIGHT}
              strokeWidth="1.5"
              opacity="0.84"
            />

            {/* Rear film-gate housing & cord loop */}
            <path
              d="M-64 26 C-82 26, -86 42, -74 52 C-66 58, -58 56, -54 64"
              stroke={INK_LIGHT}
              strokeWidth="2.05"
            />
            <circle
              cx="-67"
              cy="27"
              r="11"
              fill={INK_BG}
              stroke={INK_LIGHT}
              strokeWidth="2.15"
            />
            <circle
              cx="-67"
              cy="27"
              r="5"
              stroke={INK_MID}
              strokeWidth="1.35"
            />
            <path
              d="M-74 22 L-69 32 M-64 19 L-59 29"
              stroke={INK_MID}
              strokeWidth="0.9"
              opacity="0.75"
            />

            {/* 3D Left side depth plane */}
            <path
              d="M-46 6 L-63 14 V80 L-46 84 Z"
              fill={INK_BG}
              stroke={INK_LIGHT}
              strokeWidth="2.15"
            />
            <path
              d={buildHatchLines(-61, 20, -61, 74, 10, 13, 5)}
              stroke={INK_MID}
              strokeWidth="1.0"
              opacity="0.82"
            />

            {/* 3D Top edge plane */}
            <path
              d="M-63 14 L-46 6 H38 L21 0 L-48 0 Z"
              fill={INK_BG}
              stroke={INK_LIGHT}
              strokeWidth="1.85"
            />
            <path
              d={buildHatchLines(-42, 3, 28, 3, 9, -6, 3)}
              stroke={INK_MID}
              strokeWidth="0.9"
              opacity="0.72"
            />

            {/* 3D Underside / beveled base */}
            <path
              d="M-54 84 L-46 84 H38 L44 92 H-58 Z"
              fill={INK_BG}
              stroke={INK_LIGHT}
              strokeWidth="2.15"
            />
            <path
              d={buildHatchLines(-50, 86, 36, 86, 16, 4, 5)}
              stroke={INK_MID}
              strokeWidth="1.05"
              opacity="0.84"
            />

            {/* Main front chassis face */}
            <rect
              x="-46"
              y="6"
              width="84"
              height="78"
              rx="8"
              fill={INK_BG}
              stroke={INK_LIGHT}
              strokeWidth="2.4"
            />
            {/* Inner recessed face plate */}
            <rect
              x="-37"
              y="14"
              width="66"
              height="62"
              rx="4"
              stroke={INK_MID}
              strokeWidth="1.4"
            />
            {/* Corner rivets */}
            <circle cx="-31" cy="20" r="1.4" fill={INK_LIGHT} />
            <circle cx="23" cy="20" r="1.4" fill={INK_LIGHT} />
            <circle cx="-31" cy="70" r="1.4" fill={INK_LIGHT} />
            <circle cx="23" cy="70" r="1.4" fill={INK_LIGHT} />

            {/* Left vent louver grille */}
            <path
              d="M-29 28 H-11 M-29 34 H-11 M-29 40 H-11 M-29 46 H-11"
              stroke={INK_LIGHT}
              strokeWidth="1.45"
            />
            <path
              d={buildHatchLines(-29, 53, -15, 53, 5, 3, 14)}
              stroke={INK_MID}
              strokeWidth="0.95"
              opacity="0.82"
            />

            {/* Two detailed 3D rotary knobs */}
            <g>
              <circle
                cx="6"
                cy="34"
                r="12.5"
                fill={INK_BG}
                stroke={INK_LIGHT}
                strokeWidth="1.95"
              />
              <circle
                cx="8"
                cy="33"
                r="9.5"
                stroke={INK_MID}
                strokeWidth="1.15"
                opacity="0.85"
              />
              <circle
                cx="8"
                cy="33"
                r="3.4"
                fill={INK_BG}
                stroke={INK_LIGHT}
                strokeWidth="1.35"
              />
              <path
                d="M8 23.5 V26.5 M17.5 33 H14.5 M8 42.5 V39.5 M-1.5 33 H1.5"
                stroke={INK_MID}
                strokeWidth="1"
              />
            </g>
            <g>
              <circle
                cx="7"
                cy="59"
                r="8.5"
                fill={INK_BG}
                stroke={INK_LIGHT}
                strokeWidth="1.8"
              />
              <circle cx="8.5" cy="58.5" r="3" fill={INK_LIGHT} />
              <path
                d="M-4 66 L-1 63 M16 66 L19 63"
                stroke={INK_MID}
                strokeWidth="0.95"
                opacity="0.7"
              />
            </g>

            {/* Bottom & right chassis shading */}
            <path
              d={buildHatchLines(-34, 73, 14, 73, 12, 4, -5)}
              stroke={INK_MID}
              strokeWidth="0.95"
              opacity="0.8"
            />
            <path
              d={buildHatchLines(26, 20, 26, 66, 9, 8, 4)}
              stroke={INK_MID}
              strokeWidth="0.9"
              opacity="0.74"
            />

            {/* 3D Flared Conical Lens */}
            <g id="projector-lens">
              <path
                d="M38 22 H52 V64 H38 Z"
                fill={INK_BG}
                stroke={INK_LIGHT}
                strokeWidth="2.15"
              />
              <path
                d="M42 23 V63 M47 23 V63"
                stroke={INK_MID}
                strokeWidth="1.15"
                opacity="0.84"
              />
              <path
                d="M52 24 L89 12 V74 L52 62 Z"
                fill={INK_BG}
                stroke={INK_LIGHT}
                strokeWidth="2.35"
              />
              <path
                d="M54 32 L85 24 M54 44 L85 43 M54 51 L85 55 M54 56 L85 63 M54 60 L85 69"
                stroke={INK_MID}
                strokeWidth="1.0"
                opacity="0.84"
              />
              <ellipse
                cx="89"
                cy="43"
                rx="11.5"
                ry="31.5"
                fill={INK_BG}
                stroke={INK_LIGHT}
                strokeWidth="2.35"
              />
              <ellipse
                cx="89.5"
                cy="43"
                rx="8.2"
                ry="25.5"
                fill={INK_BG}
                stroke={INK_LIGHT}
                strokeWidth="1.5"
              />
              <path
                d="M86 24 C91 27, 94 34, 93 43 M87 56 C90 59, 92 58, 93 52"
                stroke={INK_MID}
                strokeWidth="1.2"
                opacity="0.9"
              />
            </g>

            {/* Projector Light Rays */}
            <g id="projector-rays" stroke={INK_LIGHT}>
              <path
                className="flero-beam-flicker"
                style={{ animationDelay: "0s" }}
                d="M104 16 L132 -4"
                strokeWidth="1.45"
                opacity="0.88"
              />
              <path
                className="flero-beam-flicker"
                style={{ animationDelay: "0.45s" }}
                d="M107 24 L144 9"
                strokeWidth="1.2"
                strokeDasharray="6 5"
                opacity="0.8"
              />
              <path
                className="flero-beam-flicker"
                style={{ animationDelay: "0.9s" }}
                d="M109 32 L149 24"
                strokeWidth="1.5"
                opacity="0.9"
              />
              <path
                className="flero-beam-flicker"
                style={{ animationDelay: "1.35s" }}
                d="M110 40 L140 37"
                strokeWidth="1.15"
                strokeDasharray="4 4"
                opacity="0.78"
              />
              <path
                className="flero-beam-flicker"
                style={{ animationDelay: "1.8s" }}
                d="M110 47 L150 47"
                strokeWidth="1.5"
                opacity="0.9"
              />
              <path
                className="flero-beam-flicker"
                style={{ animationDelay: "0.45s" }}
                d="M109 55 L143 60"
                strokeWidth="1.2"
                strokeDasharray="7 5"
                opacity="0.78"
              />
              <path
                className="flero-beam-flicker"
                style={{ animationDelay: "0.9s" }}
                d="M108 62 L148 73"
                strokeWidth="1.45"
                opacity="0.88"
              />
              <path
                className="flero-beam-flicker"
                style={{ animationDelay: "1.35s" }}
                d="M104 69 L136 84"
                strokeWidth="1.2"
                strokeDasharray="5 4"
                opacity="0.8"
              />
              <path
                className="flero-beam-flicker"
                style={{ animationDelay: "0s" }}
                d="M101 75 L125 94"
                strokeWidth="1.35"
                opacity="0.8"
              />
            </g>
          </g>

          {/* Open Clapperboard */}
          <g id="clapperboard" transform="translate(86 300) rotate(-16)">
            <g transform="translate(-39 -12) rotate(-28)">
              <g className="flero-clap">
                <rect
                  x="0"
                  y="-14"
                  width="76"
                  height="14"
                  rx="2"
                  fill={INK_BG}
                  stroke={INK_LIGHT}
                  strokeWidth="2.25"
                />
                <path
                  d={CLAPPER_ARM_HATCH.join(" ")}
                  stroke={INK_MID}
                  strokeWidth="1.05"
                  opacity="0.86"
                  transform="translate(0 -14)"
                />
                <path
                  d="M14 -14 L6 0 M29 -14 L21 0 M44 -14 L36 0 M59 -14 L51 0"
                  stroke={INK_LIGHT}
                  strokeWidth="1.55"
                />
                <path
                  d="M2 -16 H74"
                  stroke={INK_MID}
                  strokeWidth="1.1"
                  opacity="0.75"
                />
              </g>
            </g>

            <path
              d="M39 -10 L44 -6 V52 L39 48 Z"
              fill={INK_BG}
              stroke={INK_MID}
              strokeWidth="1.5"
            />
            <path
              d="M-39 48 L-34 52 H44 L39 48 Z"
              fill={INK_BG}
              stroke={INK_MID}
              strokeWidth="1.5"
            />

            <rect
              x="-39"
              y="-10"
              width="78"
              height="58"
              rx="3"
              fill={INK_BG}
              stroke={INK_LIGHT}
              strokeWidth="2.35"
            />
            <path
              d={CLAPPER_BASE_HATCH.join(" ")}
              stroke={INK_MID}
              strokeWidth="1.05"
              opacity="0.86"
              transform="translate(-39 -10)"
            />
            <path d="M-39 3 H39" stroke={INK_LIGHT} strokeWidth="1.85" />
            <path
              d="M-24 -10 L-32 3 M-9 -10 L-17 3 M6 -10 L-2 3 M21 -10 L13 3 M34 -10 L27 3"
              stroke={INK_LIGHT}
              strokeWidth="1.55"
            />
            <circle
              cx="-35"
              cy="-7"
              r="3"
              fill={INK_BG}
              stroke={INK_LIGHT}
              strokeWidth="1.5"
            />

            <rect
              x="-32"
              y="10"
              width="64"
              height="31"
              rx="2"
              stroke={INK_MID}
              strokeWidth="1.25"
              opacity="0.84"
            />
            <path
              d="M-26 15 H26 M-26 36 H26"
              stroke={INK_MID}
              strokeWidth="0.9"
              opacity="0.62"
            />
            <path
              d="M-30 39 L-24 33 M24 39 L30 33"
              stroke={INK_MID}
              strokeWidth="0.9"
              opacity="0.65"
            />

            <path
              d="M0 35 C0 35, -13.5 26.5, -13.5 19.2 C-13.5 14.8, -9.8 12.2, -5.8 12.5 C-3.2 12.7, -1.2 14.4, 0 16.5 C1.3 14.3, 3.4 12.5, 6.2 12.5 C10 12.5, 13.5 15, 13.5 19.4 C13.5 26.6, 0 35, 0 35 Z"
              fill={INK_BG}
              stroke={INK_LIGHT}
              strokeWidth="2.05"
            />
            <path
              d="M-8.5 20 C-7.5 24, -4 27, -2 29"
              stroke={INK_MID}
              strokeWidth="1.05"
              opacity="0.86"
            />
          </g>

          {/* Overflowing Popcorn Bucket */}
          <g id="popcorn-bucket" transform="translate(426 236) rotate(7)">
            {/* Floating popped kernels */}
            {[
              { x: -34, y: -58, r: 5.5, rot: -18, delay: "0s" },
              { x: -8, y: -67, r: 6, rot: 14, delay: "0.8s" },
              { x: 24, y: -62, r: 5.8, rot: -12, delay: "1.6s" },
              { x: 46, y: -44, r: 4.8, rot: 20, delay: "0s" },
            ].map((k, i) => (
              <g
                key={`float-${i}`}
                className="flero-pop-bob"
                style={{ animationDelay: k.delay }}
              >
                <path
                  d={popcornPuffPath(k.r)}
                  transform={`translate(${k.x} ${k.y}) rotate(${k.rot})`}
                  fill={INK_BG}
                  stroke={INK_LIGHT}
                  strokeWidth="1.6"
                />
              </g>
            ))}

            {/* Volumetric overflowing mound */}
            {POPCORN_MOUND.map((k, i) => (
              <g
                key={`puff-${i}`}
                transform={`translate(${k.x} ${k.y}) rotate(${k.rot ?? 0})`}
              >
                <path
                  d={popcornPuffPath(k.r)}
                  fill={INK_BG}
                  stroke={INK_LIGHT}
                  strokeWidth="1.7"
                />
                <path
                  d={`M${fmt(-k.r * 0.35)} ${fmt(k.r * 0.08)} Q0 ${fmt(-k.r * 0.25)} ${fmt(k.r * 0.38)} ${fmt(k.r * 0.14)}`}
                  stroke={INK_MID}
                  strokeWidth="1.0"
                  opacity="0.82"
                />
              </g>
            ))}

            {/* Tapered 3D Bucket Body */}
            <path
              d="M-42 -10 L-28 70 C-26 75, 26 75, 28 70 L42 -10 C22 -3, -22 -3, -42 -10 Z"
              fill={INK_BG}
              stroke={INK_LIGHT}
              strokeWidth="2.4"
            />
            <g stroke={INK_MID} strokeWidth="1.05" opacity="0.88">
              {POPCORN_STRIPES.map((d, i) => (
                <path key={`stripe-hatch-${i}`} d={d} />
              ))}
            </g>
            <g stroke={INK_LIGHT} strokeWidth="1.5">
              {[1, 2, 3, 4, 5, 6].map((idx) => {
                const t = idx / 7;
                return (
                  <line
                    key={`div-${idx}`}
                    x1={fmt(-42 + t * 84)}
                    y1={fmt(bucketRimY(t))}
                    x2={fmt(-28 + t * 56)}
                    y2={fmt(bucketBaseY(t))}
                  />
                );
              })}
            </g>
            <path
              d="M-43 -10 C-20 -2, 20 -2, 43 -10"
              stroke={INK_LIGHT}
              strokeWidth="2.25"
            />
            <path
              d="M-28 70 C-18 76, 18 76, 28 70"
              stroke={INK_LIGHT}
              strokeWidth="2.15"
            />
          </g>

          {/* Two Overlapping Scalloped Cinema Tickets */}
          <g id="cinema-tickets" className="flero-ticket-sway">
            {/* Rear ticket (+12deg) */}
            <g transform="translate(324 356) rotate(12)">
              <path
                d={ticketPath(78, 46, 6.5)}
                fill={INK_BG}
                stroke={INK_LIGHT}
                strokeWidth="2.05"
              />
              <rect
                x="-28"
                y="-15"
                width="56"
                height="30"
                rx="2"
                stroke={INK_MID}
                strokeWidth="1.15"
                strokeDasharray="3.5 2.5"
              />
              <path
                d="M-22 -23 V23 M22 -23 V23"
                stroke={INK_MID}
                strokeWidth="1.2"
                strokeDasharray="2.5 2.5"
              />
              <path
                d="M-16 -6 H14 M-16 2 H10 M-16 9 H6"
                stroke={INK_MID}
                strokeWidth="1.05"
                opacity="0.82"
              />
            </g>

            {/* Front ticket (-26deg) */}
            <g transform="translate(292 382) rotate(-26)">
              <path
                d={ticketPath(82, 48, 7)}
                transform="translate(2.5 2.5)"
                fill={INK_BG}
                stroke={INK_MID}
                strokeWidth="1.35"
              />
              <path
                d={ticketPath(82, 48, 7)}
                fill={INK_BG}
                stroke={INK_LIGHT}
                strokeWidth="2.25"
              />
              <path
                d={buildHatchLines(-37, -18, -25, -18, 4, 0, 36)}
                stroke={INK_MID}
                strokeWidth="0.95"
                opacity="0.72"
              />
              <rect
                x="-27"
                y="-16"
                width="54"
                height="32"
                rx="2"
                stroke={INK_LIGHT}
                strokeWidth="1.25"
              />
              <rect
                x="-23"
                y="-12"
                width="46"
                height="24"
                rx="1.5"
                stroke={INK_MID}
                strokeWidth="1.0"
                strokeDasharray="3 2.5"
              />
              <path
                d="M-27 -24 V24 M27 -24 V24"
                stroke={INK_LIGHT}
                strokeWidth="1.25"
                strokeDasharray="2.5 2.5"
              />
              <path
                d="M-17 -5 H16 M-17 1 H9 M-17 7 H14"
                stroke={INK_LIGHT}
                strokeWidth="1.15"
                opacity="0.88"
              />
              <path
                d="M31 -14 H35 M31 -9 H35 M31 -4 H35 M31 4 H35 M31 9 H35 M31 14 H35"
                stroke={INK_MID}
                strokeWidth="1.0"
              />
            </g>
          </g>

          {/* Music notes */}
          <g id="music-notes" stroke={INK_LIGHT} strokeWidth="1.95">
            {/* Upper-left beamed pair in clear sky left of upper ribbon */}
            <g className="flero-note-float" style={{ animationDelay: "0s" }}>
              <g transform="translate(202 80) rotate(-10)">
                <path d="M4 28 V4 L26 -2 V22" fill="none" />
                <path d="M4 9 L26 3" strokeWidth="2.4" />
                <ellipse
                  cx="0"
                  cy="29"
                  rx="5.5"
                  ry="3.8"
                  transform="rotate(-18 0 29)"
                  fill={INK_BG}
                />
                <ellipse
                  cx="22"
                  cy="23"
                  rx="5.5"
                  ry="3.8"
                  transform="rotate(-18 22 23)"
                  fill={INK_BG}
                />
              </g>
            </g>
            {/* Right single eighth note beside popcorn */}
            <g className="flero-note-float" style={{ animationDelay: "1.1s" }}>
              <g transform="translate(490 222) rotate(12)">
                <path
                  d="M4 22 V0 C10 2, 14 7, 13 13"
                  fill="none"
                  strokeWidth="1.85"
                />
                <ellipse
                  cx="0"
                  cy="23"
                  rx="4.6"
                  ry="3.1"
                  transform="rotate(-18 0 23)"
                  fill={INK_BG}
                />
              </g>
            </g>
            {/* Right beamed pair below popcorn */}
            <g className="flero-note-float" style={{ animationDelay: "2.2s" }}>
              <g transform="translate(468 276) rotate(-8)">
                <path d="M4 23 V3 L21 -1 V19" fill="none" strokeWidth="1.85" />
                <path d="M4 8 L21 4" strokeWidth="2.2" />
                <ellipse
                  cx="0"
                  cy="24"
                  rx="4.4"
                  ry="3"
                  transform="rotate(-18 0 24)"
                  fill={INK_BG}
                />
                <ellipse
                  cx="17"
                  cy="20"
                  rx="4.4"
                  ry="3"
                  transform="rotate(-18 17 20)"
                  fill={INK_BG}
                />
              </g>
            </g>
          </g>

          {/* Sparkles & 4-point stars */}
          <g id="sparkles" stroke={INK_LIGHT}>
            {/* Upper-left cluster */}
            <path
              className="flero-twinkle"
              style={{ animationDelay: "0s" }}
              d={star4Path(112, 198, 20)}
              fill={INK_BG}
              strokeWidth="1.85"
            />
            <path
              className="flero-twinkle"
              style={{ animationDelay: "0.9s" }}
              d={star4Path(136, 168, 11.5)}
              fill={INK_BG}
              strokeWidth="1.65"
            />
            <path
              className="flero-twinkle"
              style={{ animationDelay: "1.7s" }}
              d="M174 128 V142 M167 135 H181"
              strokeWidth="1.55"
            />
            <path
              className="flero-twinkle"
              style={{ animationDelay: "0.9s" }}
              d={star4Path(96, 224, 4.5)}
              fill={INK_LIGHT}
              strokeWidth="0.6"
            />

            {/* Mid-right sparkle in clear space beside tickets */}
            <path
              className="flero-twinkle"
              style={{ animationDelay: "1.7s" }}
              d="M376 336 V350 M369 343 H383"
              strokeWidth="1.55"
            />

            {/* Lower cluster between bottom badges */}
            <path
              className="flero-twinkle"
              style={{ animationDelay: "0s" }}
              d="M216 410 V422 M210 416 H222"
              strokeWidth="1.5"
            />
            <path
              className="flero-twinkle"
              style={{ animationDelay: "0.9s" }}
              d={star4Path(274, 444, 14.5)}
              fill={INK_BG}
              strokeWidth="1.75"
            />
            <path
              className="flero-twinkle"
              style={{ animationDelay: "1.7s" }}
              d={star4Path(249, 446, 6.5)}
              fill={INK_BG}
              strokeWidth="1.45"
            />
          </g>
        </g>
      </svg>

      {/* Handwritten italic callouts (crisp, unfiltered) */}
      <p
        style={HAND_FONT}
        className="absolute left-[55%] top-[6%] -rotate-[4deg] whitespace-nowrap text-[24px] font-bold leading-[1.15] tracking-wide text-[#f4f2ec] lg:text-[28px]"
      >
        Movie night,
        <br />
        synced in real time.
      </p>

      <p
        style={HAND_FONT}
        className="absolute bottom-[23%] right-[4%] -rotate-[3deg] text-[16px] font-normal leading-[1.25] tracking-wide text-[#dfd2b5] lg:text-[18px]"
      >
        your private
        <br />
        screen is ready
      </p>

      {/* Tilted bordered pill badges (crisp, unfiltered) */}
      <span
        className="flero-badge-float absolute left-[4%] top-[13%]"
        style={{ animationDelay: "0s" }}
      >
        <span className={`${BADGE_CLASS} -rotate-[5deg]`}>
          GRAB YOUR SNACKS
        </span>
      </span>
      <span
        className="flero-badge-float absolute bottom-[8%] left-[12%]"
        style={{ animationDelay: "1.4s" }}
      >
        <span className={`${BADGE_CLASS} rotate-[3deg]`}>60 FPS</span>
      </span>
      <span
        className="flero-badge-float absolute bottom-[8%] right-[3%]"
        style={{ animationDelay: "2.8s" }}
      >
        <span className={`${BADGE_CLASS} -rotate-[3deg]`}>
          HOST &amp; GUEST ONLY
        </span>
      </span>
    </div>
  );
}
