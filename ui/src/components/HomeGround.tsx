/**
 * Home's ground: the ring-dot grid and "the river" that sweeps across the
 * Minimized state behind the composer.
 *
 * Purely decorative and `aria-hidden` throughout, and `pointer-events-none`,
 * so nothing here can take a click from the composer.
 *
 * **The river.** The first version copied the
 * Affinity source line for line, and read as dull and messy, so
 * the source is treated as a reference, not traced. What made it messy
 * was structural. The source builds two separate bands of lines, each line
 * its base curve shifted straight *down* — and a vertical shift is not a
 * parallel, so the lines crowd where the curve is steep, spread where it is
 * flat, and where the two bands converge on the left they pile into a hatch.
 *
 * So there is now one river, and its two banks are the source's two curves —
 * the upper one and the lower one, exactly where the mockup draws them. The
 * current between them is four lines *interpolated* from bank to bank (at a
 * fifth, two fifths, ...), which gives three properties no offset scheme can:
 * they can never cross or touch, their spacing widens and narrows with the
 * river itself (wide on the right where the banks are 170 apart, tighter on
 * the left at 118), and they stay perfectly smooth, because an interpolated
 * cubic is still one cubic. The banks are solid; the current is dashed, with
 * long dashes near the banks and shorter ones mid-stream, each line on its own
 * phase so no two dash patterns line up. A faint wash between the banks gives
 * the river a body, and the whole thing softens out at the window's edges
 * instead of stopping dead.
 *
 * All coordinates are the 1920x1080 artboard's; the SVG is laid over Home with
 * the same viewBox, so the river sits where the mockup has it at every size.
 */

type Point = [number, number];

/** A cubic Bezier as four points. */
type Cubic = [Point, Point, Point, Point];

/** The source's two curves — the river's banks — in artboard coordinates. */
const UPPER: Cubic = [
  [1920, 235.7],
  [1100.1, 188.1],
  [586.8, 702.5],
  [-2.1, 729.1],
];
const LOWER: Cubic = [
  [1920, 404.6],
  [1053.4, 384.4],
  [953.2, 801.1],
  [-2.1, 847.4],
];

interface Line {
  /** Where between the banks: 0 is the upper bank, 1 the lower. */
  at: number;
  width: number;
  opacity: number;
  /** `null` is a solid line. */
  dash: [number, number] | null;
  /** Where along its length this line's dash pattern starts. */
  phase?: number;
}

const LINES: Line[] = [
  { at: 0, width: 3, opacity: 0.95, dash: null },
  { at: 0.2, width: 2, opacity: 0.72, dash: [58, 18], phase: 0 },
  { at: 0.4, width: 1.7, opacity: 0.55, dash: [34, 20], phase: 29 },
  { at: 0.6, width: 1.7, opacity: 0.55, dash: [26, 20], phase: 11 },
  { at: 0.8, width: 2, opacity: 0.72, dash: [46, 18], phase: 37 },
  { at: 1, width: 3, opacity: 0.95, dash: null },
];

function lerp(a: Cubic, b: Cubic, t: number): Cubic {
  return a.map((p, i) => [
    p[0] + ((b[i]![0] - p[0]) * t),
    p[1] + ((b[i]![1] - p[1]) * t),
  ]) as Cubic;
}

const fmt = (p: Point) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
const pathOf = (c: Cubic) => `M${fmt(c[0])}C${fmt(c[1])} ${fmt(c[2])} ${fmt(c[3])}`;

/** Every line of the river, computed once. */
const RIVER = LINES.map((line) => ({ ...line, d: pathOf(lerp(UPPER, LOWER, line.at)) }));

/** The wash between the banks: down the upper bank, back up the lower one. */
const WATER = `${pathOf(UPPER)}L${fmt(LOWER[3])}C${fmt(LOWER[2])} ${fmt(LOWER[1])} ${fmt(LOWER[0])}Z`;

export default function HomeGround() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {/*
       * The dot grid, as the source draws it: small rings rather than solid
       * dots, on a 48-artboard-px pitch (measured off the PNG: centres at
       * artboard x 47.6, 95.6, ... and y 47.5, 95.5, ...).
       */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            "radial-gradient(circle, transparent calc(1.5px * var(--k, 1)), var(--color-contour) calc(1.7px * var(--k, 1)), var(--color-contour) calc(2.8px * var(--k, 1)), transparent calc(3.1px * var(--k, 1)))",
          backgroundSize: "calc(48px * var(--k, 1)) calc(48px * var(--k, 1))",
          // Centred horizontally like the river's viewBox (50% puts a tile
          // centre on the window's centre, which is artboard x 960 = 20 x 48),
          // and 9.5px down so centres land on the source's artboard rows once
          // the 62px title bar above this layer is counted.
          backgroundPosition: "calc(50% - 0.4px * var(--k, 1)) calc(9.5px * var(--k, 1))",
          opacity: 0.5,
        }}
      />
      {/*
       * The viewBox starts at the artboard's y 62 — the bottom of the title
       * bar, which sits outside this layer — so the river lands on the same
       * artboard coordinates the mockup puts it at. `slice` fills the area
       * the way a background image would.
       */}
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox="0 62 1920 1018"
        preserveAspectRatio="xMidYMin slice"
        fill="none"
      >
        <defs>
          <linearGradient id="pinlo-river-fade" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="white" stopOpacity="0.15" />
            <stop offset="0.12" stopColor="white" stopOpacity="1" />
            <stop offset="0.9" stopColor="white" stopOpacity="1" />
            <stop offset="1" stopColor="white" stopOpacity="0.35" />
          </linearGradient>
          <mask id="pinlo-river-mask" maskUnits="userSpaceOnUse" x="-10" y="0" width="1940" height="1080">
            <rect x="-10" y="0" width="1940" height="1080" fill="url(#pinlo-river-fade)" />
          </mask>
        </defs>
        <path d={WATER} mask="url(#pinlo-river-mask)" fill="var(--color-contour)" fillOpacity={0.07} stroke="none" />
        <g mask="url(#pinlo-river-mask)" stroke="var(--color-contour)" strokeLinecap="round">
          {RIVER.map((line, index) => (
            <path
              key={index}
              d={line.d}
              strokeWidth={line.width}
              strokeOpacity={line.opacity}
              strokeDasharray={line.dash ? line.dash.join(" ") : undefined}
              strokeDashoffset={line.phase}
            />
          ))}
        </g>
      </svg>
    </div>
  );
}
