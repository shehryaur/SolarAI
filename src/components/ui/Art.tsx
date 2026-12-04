/**
 * Line-art illustrations (inline SVG, no assets). Ink strokes + one green accent,
 * in the style of the onboarding screens the UI is modelled on.
 */
const INK = "#16181b";
const GREEN = "#5ccf95";
const S = { stroke: INK, strokeWidth: 2.4, strokeLinejoin: "round" as const, strokeLinecap: "round" as const };

function lerp(a: [number, number], b: [number, number], t: number): [number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Panels laid on the roof parallelogram (ridge r0→r1, eave e0→e1). */
function Panels({ r0, r1, e0, e1, cols = 4, rows = 2 }: {
  r0: [number, number]; r1: [number, number]; e0: [number, number]; e1: [number, number]; cols?: number; rows?: number;
}) {
  const at = (u: number, v: number) => lerp(lerp(r0, r1, u), lerp(e0, e1, u), v);
  const cells = [];
  const m = 0.08;
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const u0 = m + ((1 - 2 * m) * c) / cols + 0.012;
      const u1 = m + ((1 - 2 * m) * (c + 1)) / cols - 0.012;
      const v0 = 0.14 + (0.74 * r) / rows + 0.02;
      const v1 = 0.14 + (0.74 * (r + 1)) / rows - 0.02;
      const pts = [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)].map((p) => p.join(",")).join(" ");
      const mid0 = at((u0 + u1) / 2, v0);
      const mid1 = at((u0 + u1) / 2, v1);
      cells.push(
        <g key={`${c}-${r}`}>
          <polygon points={pts} fill={GREEN} {...S} strokeWidth={1.8} />
          <line x1={mid0[0]} y1={mid0[1]} x2={mid1[0]} y2={mid1[1]} stroke={INK} strokeWidth={1} opacity={0.5} />
        </g>,
      );
    }
  }
  return <>{cells}</>;
}

function Tree({ x, y, r = 16, h = 18 }: { x: number; y: number; r?: number; h?: number }) {
  return (
    <g>
      <path d={`M${x} ${y} v-${h} m0 ${h * 0.45} l-6 -6 m6 2 l6 -6`} fill="none" {...S} strokeWidth={2} />
      <circle cx={x} cy={y - h - r * 0.7} r={r} fill="#fff" {...S} />
      <circle cx={x - r * 0.35} cy={y - h - r * 0.95} r={r * 0.32} fill="none" stroke={INK} strokeWidth={1.4} opacity={0.35} />
    </g>
  );
}

function SunMark({ x, y, r = 11, spin = true }: { x: number; y: number; r?: number; spin?: boolean }) {
  const rays = Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 180) * (115 + i * 18);
    return (
      <line key={i} x1={x + Math.cos(a) * (r + 8)} y1={y + Math.sin(a) * (r + 8)} x2={x + Math.cos(a) * (r + 22)} y2={y + Math.sin(a) * (r + 22)} {...S} strokeWidth={1.8} />
    );
  });
  return (
    <g>
      <g className={spin ? "sun-rays" : undefined}>{rays}</g>
      <circle cx={x} cy={y} r={r + 4} fill="#fff" {...S} strokeWidth={1.8} />
      <circle cx={x} cy={y} r={r} fill="#fff" {...S} />
    </g>
  );
}

export type ShadeLevel = "clear" | "some" | "heavy" | "unknown";

/** Hero house. `shade` changes the trees around it; `compact` drops sky details for tiles. */
export function HouseArt({ shade = "clear", compact = false, className }: { shade?: ShadeLevel; compact?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 240 200" className={className} role="img" aria-label="House with rooftop solar panels">
      {!compact && (
        <>
          <path d="M18 62c4-10 16-10 20-2 3-6 12-6 14 1h10" fill="none" stroke={INK} strokeWidth={1.6} strokeLinecap="round" opacity={0.3} />
          <path d="M150 150 h70" stroke={INK} strokeWidth={1.4} opacity={0.2} strokeLinecap="round" />
        </>
      )}
      {shade !== "unknown" && !compact && <SunMark x={196} y={34} />}
      {shade === "unknown" && (
        <text x={46} y={64} fontSize={42} fontWeight={700} fill="#fff" stroke={INK} strokeWidth={2}>?</text>
      )}
      {compact && shade === "clear" && <SunMark x={46} y={48} r={8} spin={false} />}
      {/* ground */}
      <path d="M14 172 H226" {...S} strokeWidth={1.8} opacity={0.35} />
      {/* side wall */}
      <polygon points="120,110 204,110 204,170 120,170" fill="#fff" {...S} />
      {/* roof */}
      <polygon points="76,68 162,68 210,113 124,113" fill="#fff" {...S} />
      <Panels r0={[80, 70]} r1={[160, 70]} e0={[124, 111]} e1={[204, 111]} />
      {/* chimney */}
      <path d="M96 70 v-12 h10 v12" fill="#fff" {...S} />
      {/* gable */}
      <polygon points="36,113 76,68 124,113 124,170 40,170 40,113" fill="#fff" {...S} />
      <circle cx={80} cy={100} r={8} fill="#fff" {...S} />
      <path d="M72 100 h16 M80 92 v16" stroke={INK} strokeWidth={1.4} />
      {/* door */}
      <rect x={66} y={134} width={22} height={36} rx={2} fill="#fff" {...S} />
      <circle cx={83} cy={153} r={1.6} fill={INK} />
      {/* windows */}
      <rect x={136} y={128} width={22} height={20} rx={2} fill="#fff" {...S} />
      <rect x={170} y={128} width={22} height={20} rx={2} fill="#fff" {...S} />
      <path d="M147 128 v20 M181 128 v20" stroke={INK} strokeWidth={1.4} />
      {/* trees by shade level */}
      {shade === "clear" && <Tree x={222} y={172} r={11} h={10} />}
      {shade === "some" && <Tree x={214} y={172} r={18} h={22} />}
      {shade === "heavy" && (
        <>
          <Tree x={214} y={172} r={24} h={40} />
          <Tree x={24} y={172} r={18} h={30} />
        </>
      )}
    </svg>
  );
}

/** Small street of houses for the location step. */
export function StreetArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 300 150" className={className} role="img" aria-label="Neighbourhood">
      <path d="M10 140 H290" {...S} strokeWidth={1.8} opacity={0.35} />
      <g transform="translate(0,20) scale(0.62)">
        <polygon points="120,110 204,110 204,170 120,170" fill="#fff" {...S} />
        <polygon points="76,68 162,68 210,113 124,113" fill="#fff" {...S} />
        <Panels r0={[80, 70]} r1={[160, 70]} e0={[124, 111]} e1={[204, 111]} cols={3} />
        <polygon points="36,113 76,68 124,113 124,170 40,170 40,113" fill="#fff" {...S} />
        <rect x={66} y={134} width={22} height={36} rx={2} fill="#fff" {...S} />
      </g>
      <g transform="translate(130,6) scale(0.7)">
        <polygon points="120,110 204,110 204,170 120,170" fill="#fff" {...S} />
        <polygon points="76,68 162,68 210,113 124,113" fill="#fff" {...S} />
        <Panels r0={[80, 70]} r1={[160, 70]} e0={[124, 111]} e1={[204, 111]} />
        <polygon points="36,113 76,68 124,113 124,170 40,170 40,113" fill="#fff" {...S} />
        <rect x={66} y={134} width={22} height={36} rx={2} fill="#fff" {...S} />
        <rect x={140} y={128} width={22} height={20} rx={2} fill="#fff" {...S} />
      </g>
      <Tree x={120} y={140} r={13} h={14} />
      <Tree x={288} y={140} r={10} h={10} />
      {/* pin */}
      <g className="bob">
        <path d="M200 26 c-12 0 -20 9 -20 19 c0 14 20 30 20 30 s20 -16 20 -30 c0 -10 -8 -19 -20 -19z" fill={GREEN} {...S} />
        <circle cx={200} cy={45} r={6} fill="#fff" {...S} strokeWidth={2} />
      </g>
    </svg>
  );
}

/** Bill / receipt with a camera frame. */
export function BillArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 220 170" className={className} role="img" aria-label="Electricity bill">
      <path d="M62 18 h86 l14 14 v120 l-10 -6 -10 6 -10 -6 -10 6 -10 -6 -10 6 -10 -6 -10 6 -10 -6 -10 6z" fill="#fff" {...S} />
      <path d="M148 18 v14 h14" fill="none" {...S} />
      <rect x={76} y={36} width={40} height={10} rx={3} fill={GREEN} {...S} strokeWidth={1.8} />
      {[60, 72, 84, 96].map((y, i) => (
        <g key={y}>
          <path d={`M76 ${y} h${i % 2 ? 46 : 58}`} stroke={INK} strokeWidth={2} strokeLinecap="round" opacity={0.55} />
          <path d={`M136 ${y} h12`} stroke={INK} strokeWidth={2} strokeLinecap="round" opacity={0.55} />
        </g>
      ))}
      <path d="M76 116 h72" stroke={INK} strokeWidth={1.4} strokeDasharray="3 4" />
      <path d="M76 130 h30" {...S} />
      <path d="M126 130 h22" stroke={GREEN} strokeWidth={5} strokeLinecap="round" />
      {/* camera corners */}
      <g stroke={GREEN} strokeWidth={3.5} strokeLinecap="round" fill="none">
        <path d="M44 34 v-18 h18" />
        <path d="M176 34 v-18 h-18" />
        <path d="M44 140 v18 h18" />
        <path d="M176 140 v18 h-18" />
      </g>
    </svg>
  );
}

/** Pylon + bolt for the outage step. */
export function OutageArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 220 150" className={className} role="img" aria-label="Power cut">
      <path d="M20 140 H200" {...S} strokeWidth={1.8} opacity={0.35} />
      <path d="M70 140 L86 30 L102 140 M78 86 h16 M74 112 h24 M86 30 l-24 14 h48 z" fill="none" {...S} />
      <path d="M40 54 q46 30 92 0" fill="none" stroke={INK} strokeWidth={1.6} strokeDasharray="4 5" opacity={0.5} />
      <g className="bob">
        <path d="M150 26 l-22 42 h18 l-8 36 l30 -50 h-20 l10 -28z" fill={GREEN} {...S} />
      </g>
    </svg>
  );
}

/** Generator for the backup step. */
export function GeneratorArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 220 150" className={className} role="img" aria-label="Generator">
      <path d="M20 140 H200" {...S} strokeWidth={1.8} opacity={0.35} />
      <rect x={52} y={58} width={116} height={70} rx={10} fill="#fff" {...S} />
      <path d="M52 76 h116" {...S} strokeWidth={1.8} />
      <rect x={66} y={88} width={44} height={28} rx={4} fill={GREEN} {...S} />
      <circle cx={142} cy={102} r={12} fill="#fff" {...S} />
      <path d="M142 94 v8 l5 4" fill="none" {...S} strokeWidth={1.8} />
      <path d="M62 128 v10 M158 128 v10" {...S} />
      <path d="M84 58 v-14 h52 v14" fill="none" {...S} />
      <path d="M176 70 q10 -6 6 -16 q-4 -10 6 -18" fill="none" stroke={INK} strokeWidth={1.6} opacity={0.45} strokeLinecap="round" />
    </svg>
  );
}

/** Sun with orbiting ring, used on the agent run screen. */
const r2 = (n: number) => Math.round(n * 100) / 100;

export function SunBigArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 200" className={className} role="img" aria-label="Sun">
      <g className="sun-rays">
        {Array.from({ length: 12 }, (_, i) => {
          const a = (Math.PI / 6) * i;
          return (
            // Rounded so server and browser render identical numbers (no hydration mismatch).
            <line key={i} x1={r2(100 + Math.cos(a) * 52)} y1={r2(100 + Math.sin(a) * 52)} x2={r2(100 + Math.cos(a) * (i % 2 ? 70 : 80))} y2={r2(100 + Math.sin(a) * (i % 2 ? 70 : 80))} {...S} strokeWidth={3} />
          );
        })}
      </g>
      <circle cx={100} cy={100} r={42} fill={GREEN} {...S} strokeWidth={3} />
      <circle cx={100} cy={100} r={30} fill="#fff" {...S} strokeWidth={2.4} />
      <circle cx={88} cy={90} r={6} fill="none" stroke={INK} strokeWidth={1.6} opacity={0.35} />
    </svg>
  );
}

/** Wordmark: "Solar" + green "AI". */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`text-[26px] font-medium tracking-tight ${className}`}>
      Solar<span className="text-green-deep">AI</span>
    </span>
  );
}
