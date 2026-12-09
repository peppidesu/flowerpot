import { POT, STAGE_H, STAGE_W } from "./layout";

const INK = "#2b2230";

/** Static backdrop: sky, clouds, hills, ground and the BACK of the pot (soil). */
export function Backdrop() {
  return (
    <svg className="layer backdrop" viewBox={`0 0 ${STAGE_W} ${STAGE_H}`} aria-hidden="true" focusable="false">
      <defs>
        <filter id="wobble" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="2" seed="7" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="5" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
      <rect width={STAGE_W} height={STAGE_H} fill="#cdeef6" />
      {/* paper-ish speckles */}
      <g fill="#b6e1ec">
        {[
          [220, 300], [520, 120], [980, 260], [1260, 380], [140, 520], [1450, 560], [700, 80], [1120, 120],
        ].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="5" />
        ))}
      </g>

      {/* clouds */}
      <g className="cloud cloudA" filter="url(#wobble)">
        <Cloud x={160} y={140} s={1.1} />
      </g>
      <g className="cloud cloudB" filter="url(#wobble)">
        <Cloud x={820} y={70} s={0.8} />
      </g>
      <g className="cloud cloudC" filter="url(#wobble)">
        <Cloud x={1130} y={300} s={0.65} />
      </g>

      {/* hills */}
      <g filter="url(#wobble)">
        <path
          d="M -20 880 Q 150 700 380 790 Q 520 840 640 880 Z"
          fill="#a9e3a2" stroke={INK} strokeWidth="5" strokeLinejoin="round"
        />
        <path
          d="M 1000 880 Q 1180 720 1380 780 Q 1520 820 1640 760 L 1640 880 Z"
          fill="#98da95" stroke={INK} strokeWidth="5" strokeLinejoin="round"
        />
        {/* ground */}
        <path
          d="M -20 860 Q 400 835 800 855 T 1620 850 L 1620 1020 L -20 1020 Z"
          fill="#7fcf7a" stroke={INK} strokeWidth="6" strokeLinejoin="round"
        />
      </g>
      {/* grass tufts */}
      <g fill="none" stroke={INK} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
        {[
          [90, 930], [250, 905], [430, 960], [610, 985], [980, 988], [1170, 910], [1330, 965], [1500, 920], [60, 985], [1560, 990],
        ].map(([x, y]) => (
          <path key={`${x}-${y}`} d={`M ${x - 14} ${y} L ${x - 8} ${y - 18} M ${x} ${y} L ${x} ${y - 26} M ${x + 14} ${y} L ${x + 8} ${y - 18}`} />
        ))}
      </g>

      {/* pot shadow + back of the pot */}
      <ellipse cx={POT.cx} cy="968" rx={POT.soilRx + 40} ry="22" fill="#5fb25b" opacity="0.9" />
      <g filter="url(#wobble)">
        <ellipse cx={POT.cx} cy={POT.soilY} rx={POT.soilRx + 22} ry={POT.soilRy + 10} fill="#c9633d" stroke={INK} strokeWidth="6" />
        <ellipse cx={POT.cx} cy={POT.soilY + 2} rx={POT.soilRx} ry={POT.soilRy} fill="#6b4430" stroke={INK} strokeWidth="5" />
        <g fill="#52331f">
          {[[-0.64, -0.1, 16], [-0.16, 0.5, 22], [0.4, -0.3, 18], [0.64, 0.4, 14]].map(([u, v, rx]) => (
            <ellipse key={u} cx={POT.cx + u * POT.soilRx} cy={POT.soilY + 2 + v * POT.soilRy} rx={rx} ry={Math.max(3, POT.soilRy * 0.3)} />
          ))}
        </g>
      </g>
    </svg>
  );
}

function Cloud({ x, y, s }: { x: number; y: number; s: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} fill="#fff" stroke={INK} strokeWidth="5" strokeLinejoin="round">
      <path d="M 0 60 Q -10 20 40 24 Q 55 -20 110 10 Q 150 -14 180 30 Q 230 30 220 64 Z" />
    </g>
  );
}

/** FRONT of the pot (drawn over the plant bases). */
export function PotFront() {
  const { cx, soilY, soilRx, soilRy } = POT;
  const top = soilRx - 5; // body half-width under the rim
  const bot = top - 55; // body half-width at the base
  const rim = soilRx + 22;
  const dots = Math.round((rim * 2 - 100) / 56);
  return (
    <svg className="layer potFront" viewBox={`0 0 ${STAGE_W} ${STAGE_H}`} aria-hidden="true" focusable="false">
      <g filter="url(#wobble)" strokeLinejoin="round" strokeLinecap="round">
        {/* body */}
        <path
          d={`M ${cx - top} 745 L ${cx + top} 745 L ${cx + bot} 946 Q ${cx + bot - 3} 964 ${cx + bot - 20} 964 L ${cx - bot + 20} 964 Q ${cx - bot + 3} 964 ${cx - bot} 946 Z`}
          fill="#e5774f" stroke={INK} strokeWidth="6"
        />
        {/* rim front lip */}
        <path
          d={`M ${cx - rim} ${soilY} A ${rim} ${soilRy + 10} 0 0 0 ${cx + rim} ${soilY} L ${cx + rim} 730 Q ${cx + rim} 752 ${cx + rim - 22} 752 L ${cx - rim + 22} 752 Q ${cx - rim} 752 ${cx - rim} 730 Z`}
          fill="#f08c5f" stroke={INK} strokeWidth="6"
        />
        {/* little pattern: cream dots on the rim */}
        <g fill="#ffe7c2">
          {Array.from({ length: dots + 1 }, (_, i) => (
            <circle key={i} cx={cx - (dots * 56) / 2 + i * 56} cy={716 + (i % 2) * 6} r="7" />
          ))}
        </g>
      </g>

    </svg>
  );
}

/** Leafy mound the bouquet grows out of; it swells as the pot fills up. Scalloped outline built in px. */
function moundPath(rx: number, ry: number): string {
  const { cx, soilY } = POT;
  const baseHalf = POT.soilRx - 4;
  const pinch = Math.max(0, 1 - baseHalf / rx);
  const N = 28;
  const pts: [number, number][] = [];
  for (let i = 0; i <= N; i++) {
    const t = (Math.PI * i) / N;
    const sx = Math.cos(t) * (1 - pinch * Math.pow(1 - Math.sin(t), 2));
    pts.push([cx + rx * sx, soilY + 4 - ry * Math.pow(Math.sin(t), 0.8)]);
  }
  let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i <= N; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    const dx = mx - cx;
    const dy = my - (soilY + 40);
    const len = Math.hypot(dx, dy) || 1;
    const bump = 9 + (i % 3) * 5;
    d += ` Q ${(mx + (dx / len) * bump).toFixed(1)} ${(my + (dy / len) * bump).toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  }
  d += ` A ${baseHalf} ${POT.soilRy} 0 0 0 ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)} Z`;
  return d;
}

const LEAVES: [number, number, number][] = [
  [-0.7, 0.25, -30], [-0.35, 0.5, 20], [0.1, 0.7, -10], [0.5, 0.45, 35], [0.75, 0.2, -25], [-0.1, 0.3, 15],
  [-0.55, 0.75, 40], [0.35, 0.8, -35], [0.0, 0.92, 5], [-0.85, 0.55, -50], [0.88, 0.5, 50], [0.6, 0.7, -5],
];

export function Mound({ rx, ry }: { rx: number; ry: number }) {
  const { cx, soilY } = POT;
  return (
    <svg className="layer mound" viewBox={`0 0 ${STAGE_W} ${STAGE_H}`} aria-hidden="true" focusable="false">
      <g filter="url(#wobble)">
        <path className="moundShape" style={{ d: `path("${moundPath(rx, ry)}")` }} fill="#46a85e" stroke={INK} strokeWidth="6" strokeLinejoin="round" />
        <g fill="#6cc77c" stroke={INK} strokeWidth="3">
          {LEAVES.map(([u, v, rot], i) => (
            <ellipse
              key={i}
              cx={cx + u * rx * 0.78}
              cy={soilY - v * ry * 0.78}
              rx={20 + (i % 3) * 5}
              ry={9 + (i % 2) * 3}
              transform={`rotate(${rot} ${cx + u * rx * 0.78} ${soilY - v * ry * 0.78})`}
              className="moundLeaf"
            />
          ))}
        </g>
      </g>
    </svg>
  );
}
