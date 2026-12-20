interface InviteReelArtworkProps {
  className?: string;
}

interface Pt {
  x: number;
  y: number;
}

interface BarcodeBar {
  x: number;
  w: number;
}

interface FilmCell {
  d: string;
  hatches: string[];
}

const INK = "#e6dac1";
const INK_DIM = "#c8b692";
const SPROCKET = "#dfd2b2";
const DARK = "#141417";
const CUTOUT_FILL = "#161513";
const COIL_ARC = "#8c7d5e";
const RIM_HIGHLIGHT = "#f2ead4";

const REEL_ANGLE_DEG = -8;
const REEL_ANGLE_RAD = (REEL_ANGLE_DEG * Math.PI) / 180;
const REEL_COS = Math.cos(REEL_ANGLE_RAD);
const REEL_SIN = Math.sin(REEL_ANGLE_RAD);
const REEL_SCALE_X = 0.86;
const REEL_RADIUS = 64;
const COIL_RADIUS = 59.5;
const FRONT_CENTER: Pt = { x: 122, y: 118 };
const FRONT_LIP_CENTER: Pt = { x: 126.2, y: 117.1 };
const REAR_CENTER: Pt = { x: 140, y: 114 };
const REAR_LIP_CENTER: Pt = { x: 143.4, y: 113.2 };

const SPOKE_ANGLES = [0, 72, 144, 216, 288];
const HUB_RIVET_ANGLES = [0, 60, 120, 180, 240, 300];
const COIL_RADII = [26, 30.5, 35, 39.5, 44, 48.2];
const BARCODE_WIDTHS = [2.2, 1, 1.8, 0.9, 2.6, 1.1, 1.5, 0.9, 2.2, 1.2, 1.8];
const FRAME_COUNT = 7;

const TICKET_HW = 78;
const TICKET_HH = 39;
const TEAR_X = 38;
const MAIN_CENTER_X = -18;

const RIBBON_P0: Pt = { x: 146, y: 68 };
const RIBBON_P1: Pt = { x: 192, y: 106 };
const RIBBON_P2: Pt = { x: 232, y: 18 };
const RIBBON_P3: Pt = { x: 306, y: 104 };

const SPARKLES: ReadonlyArray<{ x: number; y: number; scale: number; delay: string; strokeW: number }> = [
  { x: 180, y: 199, scale: 0.72, delay: "0s", strokeW: 1.7 },
  { x: 263, y: 34, scale: 0.96, delay: "1.1s", strokeW: 1.35 },
  { x: 325, y: 56, scale: 0.56, delay: "2.1s", strokeW: 1.9 },
];

const INK_FLECKS: ReadonlyArray<{ cx: number; cy: number; r: number }> = [
  { cx: 194, cy: 209, r: 1.15 },
  { cx: 247, cy: 29, r: 1.2 },
  { cx: 311, cy: 45, r: 1.05 },
];

const SHINE_TICKS = [
  { deg: -102, r0: 71, r1: 86, hw0: 0.5, hw1: 1.15 },
  { deg: -88, r0: 72, r1: 98, hw0: 0.6, hw1: 1.45 },
  { deg: -74, r0: 72, r1: 94, hw0: 0.6, hw1: 1.35 },
  { deg: -61, r0: 71, r1: 87, hw0: 0.5, hw1: 1.15 },
  { deg: -49, r0: 71, r1: 83, hw0: 0.45, hw1: 0.95 },
].map(({ deg, r0, r1, hw0, hw1 }) => {
  const rad = (deg * Math.PI) / 180;
  const cx = Math.cos(rad);
  const sy = Math.sin(rad);
  const nx = -sy;
  const ny = cx;
  const ox = 126;
  const oy = 114;
  const p = (r: number, o: number) => `${(ox + cx * r + nx * o).toFixed(1)},${(oy + sy * r + ny * o).toFixed(1)}`;
  return `M ${p(r0, -hw0)} L ${p(r1, -hw1)} L ${p(r1, hw1)} L ${p(r0, hw0)} Z`;
});

const STIPPLE_DOTS: Pt[] = Array.from({ length: 14 }, (_, idx) => {
  const col = idx % 7;
  const row = Math.floor(idx / 7);
  const x = -60 + col * 14 + (row === 1 ? 4.5 : 0);
  const y = row === 0 ? -23.5 + (col % 2) * 1.4 : 23.5 - (col % 2) * 1.4;
  return { x, y };
});

function fmtPt(pt: Pt): string {
  return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
}

function polarPt(radius: number, deg: number): Pt {
  const rad = (deg * Math.PI) / 180;
  return { x: Math.cos(rad) * radius, y: Math.sin(rad) * radius };
}

function reelPt(center: Pt, radius: number, deg: number): Pt {
  const rad = (deg * Math.PI) / 180;
  const lx = Math.cos(rad) * radius * REEL_SCALE_X;
  const ly = Math.sin(rad) * radius;
  return {
    x: center.x + lx * REEL_COS - ly * REEL_SIN,
    y: center.y + lx * REEL_SIN + ly * REEL_COS,
  };
}

function bezierPt(t: number): Pt {
  const u = 1 - t;
  return {
    x:
      u * u * u * RIBBON_P0.x +
      3 * u * u * t * RIBBON_P1.x +
      3 * u * t * t * RIBBON_P2.x +
      t * t * t * RIBBON_P3.x,
    y:
      u * u * u * RIBBON_P0.y +
      3 * u * u * t * RIBBON_P1.y +
      3 * u * t * t * RIBBON_P2.y +
      t * t * t * RIBBON_P3.y,
  };
}

function bezierNormal(t: number): Pt {
  const u = 1 - t;
  const dx =
    3 * u * u * (RIBBON_P1.x - RIBBON_P0.x) +
    6 * u * t * (RIBBON_P2.x - RIBBON_P1.x) +
    3 * t * t * (RIBBON_P3.x - RIBBON_P2.x);
  const dy =
    3 * u * u * (RIBBON_P1.y - RIBBON_P0.y) +
    6 * u * t * (RIBBON_P2.y - RIBBON_P1.y) +
    3 * t * t * (RIBBON_P3.y - RIBBON_P2.y);
  const len = Math.hypot(dx, dy) || 1;
  return { x: -dy / len, y: dx / len };
}

function ribbonHalfWidth(t: number): number {
  return 12.2 + t * 2.4;
}

function offsetPt(t: number, factor: number): Pt {
  const p = bezierPt(t);
  const n = bezierNormal(t);
  const d = ribbonHalfWidth(t) * factor;
  return { x: p.x + n.x * d, y: p.y + n.y * d };
}

function sampleEdge(startT: number, endT: number, factor: number, steps: number): Pt[] {
  return Array.from({ length: steps + 1 }, (_, idx) =>
    offsetPt(startT + ((endT - startT) * idx) / steps, factor),
  );
}

function quadPath(top: Pt[], bottom: Pt[]): string {
  return `M ${top.map(fmtPt).join(" L ")} L ${[...bottom].reverse().map(fmtPt).join(" L ")} Z`;
}

function buildRibbon() {
  const topOuter = sampleEdge(0, 1, 1, 30);
  const botOuter = sampleEdge(0, 1, -1, 30);
  const topInnerBorder = sampleEdge(0, 1, 0.91, 30);
  const botInnerBorder = sampleEdge(0, 1, -0.91, 30);
  const topRail = sampleEdge(0, 1, 0.62, 30);
  const botRail = sampleEdge(0, 1, -0.62, 30);

  const cells: FilmCell[] = Array.from({ length: FRAME_COUNT }, (_, idx) => {
    const t0 = 0.03 + (idx / FRAME_COUNT) * 0.94 + 0.011;
    const t1 = 0.03 + ((idx + 1) / FRAME_COUNT) * 0.94 - 0.011;
    const top = sampleEdge(t0, t1, 0.54, 4);
    const bot = sampleEdge(t0, t1, -0.54, 4);
    const span = t1 - t0;
    const hatches = [0.24, 0.52, 0.78].map((frac, hIdx) => {
      const a = offsetPt(t0 + span * Math.max(0.08, frac - 0.14), hIdx === 1 ? -0.44 : -0.32);
      const b = offsetPt(t0 + span * Math.min(0.94, frac + 0.16), hIdx === 1 ? 0.44 : 0.34);
      return `M ${fmtPt(a)} L ${fmtPt(b)}`;
    });
    return { d: quadPath(top, bot), hatches };
  });

  const sprockets: string[] = [];
  for (let i = 1; i <= 15; i++) {
    const t = i / 16;
    const dt = 0.014;
    for (const side of [1, -1]) {
      const inner = 0.68 * side;
      const outer = 0.86 * side;
      sprockets.push(
        `M ${fmtPt(offsetPt(t - dt, inner))} ` +
          `L ${fmtPt(offsetPt(t + dt, inner))} ` +
          `L ${fmtPt(offsetPt(t + dt, outer))} ` +
          `L ${fmtPt(offsetPt(t - dt, outer))} Z`,
      );
    }
  }

  return {
    bodyPath: quadPath(topOuter, botOuter),
    topEdge: `M ${topOuter.map(fmtPt).join(" L ")}`,
    botEdge: `M ${botOuter.map(fmtPt).join(" L ")}`,
    topInner: `M ${topInnerBorder.map(fmtPt).join(" L ")}`,
    botInner: `M ${botInnerBorder.map(fmtPt).join(" L ")}`,
    topRail: `M ${topRail.map(fmtPt).join(" L ")}`,
    botRail: `M ${botRail.map(fmtPt).join(" L ")}`,
    cells,
    sprockets,
  };
}

function buildBarrel() {
  const dx = REAR_CENTER.x - FRONT_CENTER.x;
  const dy = REAR_CENTER.y - FRONT_CENTER.y;
  const rx = dx * REEL_COS + dy * REEL_SIN;
  const ry = -dx * REEL_SIN + dy * REEL_COS;
  const tangentCenterDeg = (Math.atan2(ry, rx / REEL_SCALE_X) * 180) / Math.PI;
  const tStart = tangentCenterDeg - 90;
  const tEnd = tangentCenterDeg + 90;
  const steps = 26;

  const arcPts = (center: Pt, radius: number) =>
    Array.from({ length: steps + 1 }, (_, i) =>
      reelPt(center, radius, tStart + ((tEnd - tStart) * i) / steps),
    );

  const hullPath = (cA: Pt, cB: Pt, radius: number) =>
    quadPath(arcPts(cB, radius), arcPts(cA, radius));

  const coilGrooves = [0.12, 0.24, 0.36, 0.48, 0.6, 0.72, 0.84, 0.94].map((frac, idx) => {
    const center = { x: FRONT_CENTER.x + dx * frac, y: FRONT_CENTER.y + dy * frac };
    return {
      d: `M ${arcPts(center, COIL_RADIUS).map(fmtPt).join(" L ")}`,
      light: idx % 2 === 0,
    };
  });

  const flankHatch = Array.from({ length: 17 }, (_, i) => {
    const deg = tStart + 5 + ((tEnd - tStart - 10) * i) / 16;
    const a = reelPt(FRONT_CENTER, COIL_RADIUS - 0.5, deg);
    const b = reelPt(REAR_CENTER, COIL_RADIUS - 0.5, deg);
    return `M ${fmtPt(a)} L ${fmtPt(b)}`;
  });

  return {
    coilHull: hullPath(FRONT_CENTER, REAR_CENTER, COIL_RADIUS),
    frontLipHull: hullPath(FRONT_CENTER, FRONT_LIP_CENTER, REEL_RADIUS),
    coilGrooves,
    flankHatch,
  };
}

function buildCutoutPath(rIn = 22.5, rOut = 50.8, aIn = 18.5, aOut = 26.8): string {
  const rad = 5.2;
  const p = (r: number, deg: number) => fmtPt(polarPt(r, deg - 90));
  return [
    `M ${p(rIn + rad, -aIn + 1.5)}`,
    `Q ${p(rIn, -aIn)} ${p(rIn, -aIn + 8.5)}`,
    `A ${rIn},${rIn} 0 0 1 ${p(rIn, aIn - 8.5)}`,
    `Q ${p(rIn, aIn)} ${p(rIn + rad, aIn - 1.5)}`,
    `L ${p(rOut - rad, aOut - 1.5)}`,
    `Q ${p(rOut, aOut)} ${p(rOut, aOut - 6.8)}`,
    `A ${rOut},${rOut} 0 0 0 ${p(rOut, -aOut + 6.8)}`,
    `Q ${p(rOut, -aOut)} ${p(rOut - rad, -aOut + 1.5)}`,
    "Z",
  ].join(" ");
}

function buildCutoutBevelPath(): string {
  const p = (r: number, deg: number) => fmtPt(polarPt(r, deg - 90));
  return `M ${p(28, 17)} L ${p(45.6, 25)} Q ${p(50, 26)} ${p(50.2, 20)} A 50.2,50.2 0 0 0 ${p(50.2, -17)}`;
}

function buildNotchedRect(x0: number, y0: number, x1: number, y1: number, r: number): string {
  return [
    `M ${(x0 + r).toFixed(1)},${y0.toFixed(1)}`,
    `L ${(x1 - r).toFixed(1)},${y0.toFixed(1)}`,
    `A ${r},${r} 0 0 0 ${x1.toFixed(1)},${(y0 + r).toFixed(1)}`,
    `L ${x1.toFixed(1)},${(y1 - r).toFixed(1)}`,
    `A ${r},${r} 0 0 0 ${(x1 - r).toFixed(1)},${y1.toFixed(1)}`,
    `L ${(x0 + r).toFixed(1)},${y1.toFixed(1)}`,
    `A ${r},${r} 0 0 0 ${x0.toFixed(1)},${(y1 - r).toFixed(1)}`,
    `L ${x0.toFixed(1)},${(y0 + r).toFixed(1)}`,
    `A ${r},${r} 0 0 0 ${(x0 + r).toFixed(1)},${y0.toFixed(1)}`,
    "Z",
  ].join(" ");
}

function buildBarcodeBars(startX: number, scale: number, gap: number): BarcodeBar[] {
  let cursor = startX;
  return BARCODE_WIDTHS.map((raw) => {
    const w = Number((raw * scale).toFixed(2));
    const bar = { x: Number(cursor.toFixed(2)), w };
    cursor += w + gap;
    return bar;
  });
}

function buildRimHatch(): string[] {
  const paths: string[] = [];
  for (let i = 0; i < 60; i++) {
    const deg = i * 6;
    const isMajor = i % 5 === 0;
    const a = polarPt(54.8, deg);
    const b = polarPt(isMajor ? 58.3 : 57.3, deg);
    paths.push(`M ${fmtPt(a)} L ${fmtPt(b)}`);
  }
  return paths;
}

function buildSpokeHatch(): string[] {
  const paths: string[] = [];
  for (const base of SPOKE_ANGLES) {
    const spokeCenter = base + 36;
    for (const offset of [-3.6, 0, 3.6]) {
      const a = polarPt(21.5, spokeCenter + offset - 90);
      const b = polarPt(50.2, spokeCenter + offset - 90);
      paths.push(`M ${fmtPt(a)} L ${fmtPt(b)}`);
    }
  }
  return paths;
}

const RIBBON = buildRibbon();
const BARREL = buildBarrel();
const CUTOUT_PATH = buildCutoutPath();
const CUTOUT_BEVEL = buildCutoutBevelPath();
const RIM_HATCH = buildRimHatch();
const SPOKE_HATCH = buildSpokeHatch();
const BARCODE_BARS = buildBarcodeBars(44.5, 0.72, 0.86);

const MAIN_BORDER_OUTER = buildNotchedRect(-69.5, -30.5, 33.5, 30.5, 4.5);
const MAIN_BORDER_INNER = buildNotchedRect(-66.5, -27.5, 30.5, 27.5, 3.2);
const STUB_BORDER_INNER = buildNotchedRect(41.5, -27.5, 68.5, 27.5, 2.8);

const TICKET_PATH = [
  `M ${-TICKET_HW + 7},${-TICKET_HH}`,
  `L ${TEAR_X - 2.8},${-TICKET_HH}`,
  `A 2.8,2.8 0 0 0 ${TEAR_X + 2.8},${-TICKET_HH}`,
  `L ${TICKET_HW - 7},${-TICKET_HH}`,
  `A 7,7 0 0 0 ${TICKET_HW},${-TICKET_HH + 7}`,
  `L ${TICKET_HW},-4.6`,
  `A 4.6,4.6 0 0 0 ${TICKET_HW},4.6`,
  `L ${TICKET_HW},${TICKET_HH - 7}`,
  `A 7,7 0 0 0 ${TICKET_HW - 7},${TICKET_HH}`,
  `L ${TEAR_X + 2.8},${TICKET_HH}`,
  `A 2.8,2.8 0 0 0 ${TEAR_X - 2.8},${TICKET_HH}`,
  `L ${-TICKET_HW + 7},${TICKET_HH}`,
  `A 7,7 0 0 0 ${-TICKET_HW},${TICKET_HH - 7}`,
  `L ${-TICKET_HW},4.6`,
  `A 4.6,4.6 0 0 0 ${-TICKET_HW},-4.6`,
  `L ${-TICKET_HW},${-TICKET_HH + 7}`,
  `A 7,7 0 0 0 ${-TICKET_HW + 7},${-TICKET_HH}`,
  "Z",
].join(" ");

const SPARKLE_PATH =
  "M 0,-9 C 0.8,-2.8 2.8,-0.8 9,0 C 2.8,0.8 0.8,2.8 0,9 C -0.8,2.8 -2.8,0.8 -9,0 C -2.8,-0.8 -0.8,-2.8 0,-9 Z";

export function InviteReelArtwork({ className = "" }: InviteReelArtworkProps) {
  return (
    <svg
      viewBox="38 12 318 206"
      preserveAspectRatio="xMidYMid meet"
      overflow="visible"
      fill="none"
      role="img"
      aria-label="Vintage film reel and private screening pass illustration"
      className={className ? `w-full h-full ${className}` : "w-full h-full"}
    >
      <defs>
        <linearGradient id="flero-metal-face" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#f2ead4" />
          <stop offset="52%" stopColor="#dfd2b2" />
          <stop offset="100%" stopColor="#b8a47c" />
        </linearGradient>

        <linearGradient id="flero-metal-rim" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#c9b894" />
          <stop offset="50%" stopColor="#8e7e5e" />
          <stop offset="100%" stopColor="#dfd2b2" />
        </linearGradient>

        <linearGradient id="flero-ticket-paper" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#f4ecd8" />
          <stop offset="56%" stopColor="#e5d8b8" />
          <stop offset="100%" stopColor="#d5c59f" />
        </linearGradient>

        <linearGradient id="flero-film-sheen" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#dfd2b2" />
          <stop offset="100%" stopColor="#9b8c6b" />
        </linearGradient>

        <filter id="flero-ticket-shadow" x="-25%" y="-25%" width="150%" height="150%">
          <feDropShadow dx="-4" dy="6" stdDeviation="4" floodColor="#000000" floodOpacity="0.65" />
        </filter>

        <filter id="flero-woodcut-ink" x="-12%" y="-12%" width="124%" height="124%">
          <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="4" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="0.85" />
        </filter>

        <clipPath id="flero-cutout-clip">
          <path d={CUTOUT_PATH} />
        </clipPath>
      </defs>

      {/* Layer 1: Ground shadow, motion arcs, burst ticks, and twinkling stars */}
      <g strokeLinecap="round" strokeLinejoin="round">
        <ellipse cx="128" cy="186" rx="68" ry="8" fill="#070709" opacity="0.72" />

        <g filter="url(#flero-woodcut-ink)">
          <g stroke={INK_DIM} strokeWidth="1.05" opacity="0.54">
            <path d="M 52,186 Q 108,194 166,184" />
            <path d="M 70,193 Q 114,199 152,191" />
            <path d="M 92,199 Q 118,202 138,198" />
          </g>

          <g stroke={INK} opacity="0.82">
            <path d="M 60,72 A 64,68 -8 0 0 49,114" strokeWidth="1.2" />
            <path d="M 55,66 A 70,74 -8 0 0 44,96" strokeWidth="0.95" opacity="0.65" />
          </g>

          <g fill={INK}>
            {SHINE_TICKS.map((d, idx) => (
              <path key={idx} d={d} opacity={idx === 1 || idx === 2 ? 0.95 : 0.78} />
            ))}
          </g>
        </g>

        {SPARKLES.map((star) => (
          <g key={`${star.x}-${star.y}`} transform={`translate(${star.x}, ${star.y}) scale(${star.scale})`}>
            <path
              className="flero-twinkle"
              style={{ animationDelay: star.delay }}
              d={SPARKLE_PATH}
              fill={DARK}
              stroke={INK}
              strokeWidth={star.strokeW}
            />
          </g>
        ))}

        {INK_FLECKS.map((dot) => (
          <circle key={`${dot.cx}-${dot.cy}`} cx={dot.cx} cy={dot.cy} r={dot.r} fill={INK_DIM} opacity="0.88" />
        ))}
      </g>

      {/* Layer 2: Flowing 3D perforated celluloid filmstrip */}
      <g className="flero-ribbon-sway" strokeLinecap="round" strokeLinejoin="round">
        <path d={RIBBON.bodyPath} fill={DARK} stroke={INK} strokeWidth="1.6" />
        <path d={RIBBON.topInner} stroke={INK} strokeWidth="0.7" opacity="0.58" />
        <path d={RIBBON.botInner} stroke={INK} strokeWidth="0.7" opacity="0.58" />
        <path d={RIBBON.topRail} stroke={INK_DIM} strokeWidth="0.9" opacity="0.85" />
        <path d={RIBBON.botRail} stroke={INK_DIM} strokeWidth="0.9" opacity="0.85" />

        {RIBBON.cells.map((cell, idx) => (
          <g key={idx}>
            <path d={cell.d} fill="url(#flero-film-sheen)" fillOpacity="0.32" stroke={DARK} strokeWidth="1.2" />
            <g stroke={INK} strokeWidth="0.85" opacity="0.46">
              {cell.hatches.map((h, hIdx) => (
                <path key={hIdx} d={h} />
              ))}
            </g>
          </g>
        ))}

        <path d={RIBBON.topEdge} stroke={INK} strokeWidth="1.6" />
        <path d={RIBBON.botEdge} stroke={INK} strokeWidth="1.6" />

        {RIBBON.sprockets.map((d, idx) => (
          <path key={idx} d={d} fill={SPROCKET} stroke="none" opacity="0.96" />
        ))}
      </g>

      {/* Layer 3: Solid engraved 3D vintage film reel */}
      <g strokeLinecap="round" strokeLinejoin="round">
        {/* Rear flange outer thickness lip and main bevel face */}
        <g transform={`translate(${REAR_LIP_CENTER.x}, ${REAR_LIP_CENTER.y}) rotate(${REEL_ANGLE_DEG}) scale(${REEL_SCALE_X}, 1)`}>
          <circle cx="0" cy="0" r={REEL_RADIUS} fill="url(#flero-metal-rim)" stroke={DARK} strokeWidth="2.2" />
        </g>

        <g transform={`translate(${REAR_CENTER.x}, ${REAR_CENTER.y}) rotate(${REEL_ANGLE_DEG}) scale(${REEL_SCALE_X}, 1)`}>
          <circle cx="0" cy="0" r={REEL_RADIUS} fill="url(#flero-metal-rim)" stroke={DARK} strokeWidth="2.2" />
          <circle cx="0" cy="0" r="61" fill="none" stroke={INK} strokeWidth="0.85" opacity="0.65" />
        </g>

        {/* Wound dark-and-cream film cylinder between rear and front flanges */}
        <path d={BARREL.coilHull} fill="#181714" stroke={DARK} strokeWidth="2" />
        {BARREL.coilGrooves.map((groove, idx) => (
          <path
            key={idx}
            d={groove.d}
            stroke={groove.light ? INK_DIM : COIL_ARC}
            strokeWidth={groove.light ? "1.15" : "0.95"}
            opacity={groove.light ? 0.72 : 0.48}
          />
        ))}
        <g stroke={DARK} strokeWidth="0.8" opacity="0.48">
          {BARREL.flankHatch.map((d, idx) => (
            <path key={idx} d={d} />
          ))}
        </g>

        {/* Extruded 3D rim edge on the front flange */}
        <path d={BARREL.frontLipHull} fill="url(#flero-metal-rim)" stroke={DARK} strokeWidth="2.1" />

        {/* Front flange perspective wrapper with fixed metallic sheen and spinning spool */}
        <g transform={`translate(${FRONT_CENTER.x}, ${FRONT_CENTER.y}) rotate(${REEL_ANGLE_DEG}) scale(${REEL_SCALE_X}, 1)`}>
          <circle cx="0" cy="0" r={REEL_RADIUS} fill="url(#flero-metal-face)" />

          <g className="flero-reel-spin">
            <circle cx="0" cy="0" r="59" fill="none" stroke={DARK} strokeWidth="1.4" />
            <circle cx="0" cy="0" r="54" fill="none" stroke={DARK} strokeWidth="0.9" />

            <g stroke={DARK} strokeWidth="0.72" opacity="0.34">
              {RIM_HATCH.map((d, idx) => (
                <path key={idx} d={d} />
              ))}
            </g>

            <g stroke={DARK} strokeWidth="0.8" opacity="0.55">
              {SPOKE_HATCH.map((d, idx) => (
                <path key={idx} d={d} />
              ))}
            </g>

            {SPOKE_ANGLES.map((angle) => (
              <g key={angle} transform={`rotate(${angle})`}>
                <path d={CUTOUT_PATH} fill={CUTOUT_FILL} />
                <g clipPath="url(#flero-cutout-clip)">
                  {COIL_RADII.map((r, rIdx) => (
                    <circle
                      key={r}
                      cx="0"
                      cy="0"
                      r={r}
                      fill="none"
                      stroke={COIL_ARC}
                      strokeWidth={rIdx % 2 === 0 ? "1.05" : "0.8"}
                      strokeOpacity="0.45"
                    />
                  ))}
                  <path d={CUTOUT_BEVEL} fill="none" stroke="#c9b894" strokeWidth="2.5" strokeOpacity="0.7" />
                </g>
                <path d={CUTOUT_PATH} fill="none" stroke={DARK} strokeWidth="1.85" />
              </g>
            ))}

            {/* Central mechanical hub with bevel ring, 6 spindle rivets, and keyed axle */}
            <circle cx="0" cy="0" r="19" fill="url(#flero-metal-face)" stroke={DARK} strokeWidth="1.8" />
            <circle cx="0" cy="0" r="16.4" fill="none" stroke="#8e7e5e" strokeWidth="0.7" opacity="0.6" />
            <circle cx="0" cy="0" r="14" fill="none" stroke={DARK} strokeWidth="1.05" />

            {HUB_RIVET_ANGLES.map((angle) => {
              const pt = polarPt(10.5, angle - 90);
              return (
                <g key={angle}>
                  <circle cx={pt.x} cy={pt.y} r="1.95" fill={DARK} />
                  <circle cx={pt.x - 0.5} cy={pt.y - 0.5} r="0.45" fill={INK_DIM} opacity="0.45" />
                </g>
              );
            })}

            <circle cx="0" cy="0" r="5.5" fill={DARK} />
            <rect x="-1.25" y="-7.2" width="2.5" height="2.6" rx="0.3" fill={DARK} />
          </g>

          <circle cx="0" cy="0" r={REEL_RADIUS} fill="none" stroke={DARK} strokeWidth="2.2" />
          <circle cx="0" cy="0" r="62.2" fill="none" stroke={RIM_HIGHLIGHT} strokeWidth="0.8" opacity="0.72" />
        </g>
      </g>

      {/* Layer 4: Foreground scalloped ticket with crisp unfiltered typography */}
      <g filter="url(#flero-ticket-shadow)">
        <g transform="translate(262, 142) rotate(-17)">
          <g className="flero-ticket-sway" strokeLinecap="round" strokeLinejoin="round">
            <path d={TICKET_PATH} fill="url(#flero-ticket-paper)" stroke={DARK} strokeWidth="2" />

            <path d={MAIN_BORDER_OUTER} fill="none" stroke={DARK} strokeWidth="1.1" />
            <path d={MAIN_BORDER_INNER} fill="none" stroke={DARK} strokeWidth="0.6" />
            <path d={STUB_BORDER_INNER} fill="none" stroke={DARK} strokeWidth="0.75" opacity="0.78" />

            <g fill={DARK} opacity="0.22">
              {STIPPLE_DOTS.map((pt, idx) => (
                <circle key={idx} cx={pt.x} cy={pt.y} r="0.65" />
              ))}
              <path d="M -61,-23 L -56,-23 M -61,-23 L -61,-18" stroke={DARK} strokeWidth="0.7" />
              <path d="M 25,-23 L 20,-23 M 25,-23 L 25,-18" stroke={DARK} strokeWidth="0.7" />
              <path d="M -61,23 L -56,23 M -61,23 L -61,18" stroke={DARK} strokeWidth="0.7" />
              <path d="M 25,23 L 20,23 M 25,23 L 25,18" stroke={DARK} strokeWidth="0.7" />
            </g>

            <line
              x1={TEAR_X}
              y1="-33"
              x2={TEAR_X}
              y2="33"
              stroke={DARK}
              strokeWidth="1.15"
              strokeDasharray="2.5 3.1"
            />

            <g fill={DARK}>
              {BARCODE_BARS.map((bar) => (
                <rect key={bar.x} x={bar.x} y="-22" width={bar.w} height="44" rx="0.2" />
              ))}
            </g>

            <text
              x={MAIN_CENTER_X}
              y="-10"
              textAnchor="middle"
              fill={DARK}
              fontFamily="var(--font-sans)"
              fontSize="11.4"
              fontWeight="800"
              letterSpacing="0.04em"
            >
              PRIVATE PASS
            </text>

            <line x1="-54" y1="1.1" x2="-40" y2="1.1" stroke={DARK} strokeWidth="0.9" />
            <text
              x={MAIN_CENTER_X}
              y="4"
              textAnchor="middle"
              fill={DARK}
              fontFamily="var(--font-sans)"
              fontSize="8.2"
              fontWeight="700"
              letterSpacing="0.18em"
            >
              FLERO
            </text>
            <line x1="4" y1="1.1" x2="18" y2="1.1" stroke={DARK} strokeWidth="0.9" />

            <text
              x={MAIN_CENTER_X}
              y="18"
              textAnchor="middle"
              fill={DARK}
              fontFamily="var(--font-sans)"
              fontSize="8.4"
              fontWeight="700"
              letterSpacing="0.055em"
            >
              SCREENING ROOM
            </text>
          </g>
        </g>
      </g>
    </svg>
  );
}
