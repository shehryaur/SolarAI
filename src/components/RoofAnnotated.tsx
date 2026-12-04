"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Share2 } from "lucide-react";
import type { Language } from "@/contracts";
import type { RoofScanResult } from "./RoofScanner";
import { t } from "./ui/kit";

const HALF_FOV = 28;
const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const COMPASS_UR = ["شمال", "شمال مشرق", "مشرق", "جنوب مشرق", "جنوب", "جنوب مغرب", "مغرب", "شمال مغرب"];
const dirName = (az: number, lang: Language) => (lang === "ur" ? COMPASS_UR : COMPASS)[Math.round((((az % 360) + 360) % 360) / 45) % 8];
/** Signed smallest difference b − a in degrees (−180..180). */
const diff = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

/** Index of the frame facing closest to `az` (frames without heading count as 180°). */
export function frameClosestTo(r: Pick<RoofScanResult, "frames">, az: number): number {
  let best = 0;
  let bestD = Infinity;
  r.frames.forEach((f, i) => {
    const d = Math.abs(diff(f.headingDeg ?? 180, az));
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** The roof photo facing the panels' direction, with obstacles boxed and the build direction marked. */
export function RoofAnnotated({ result, lang, tiltDeg, azimuthDeg }: { result: RoofScanResult; lang: Language; tiltDeg?: number; azimuthDeg?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const az = azimuthDeg ?? result.recommended.azimuthDeg;
  const tilt = tiltDeg ?? result.recommended.tiltDeg;
  const idx = useMemo(() => frameClosestTo(result, az), [result, az]);
  const [ready, setReady] = useState(false);
  const label = `${t(lang, "Panels face", "پینل رخ")} ${dirName(az, lang)} · ${t(lang, "tilt", "جھکاؤ")} ${Math.round(tilt)}°`;

  useEffect(() => {
    const frame = result.frames[idx];
    const c = canvasRef.current;
    if (!frame || !c) return;
    const img = new Image();
    img.onload = () => {
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const g = c.getContext("2d");
      if (!g) return;
      const W = c.width;
      const H = c.height;
      const u = Math.max(W, H) / 400; // scale unit
      g.drawImage(img, 0, 0);
      g.font = `600 ${Math.round(13 * u)}px Poppins, system-ui, sans-serif`;
      g.textBaseline = "middle";

      const pill = (x: number, y: number, text: string, bg: string, fg: string) => {
        const pw = g.measureText(text).width + 16 * u;
        const ph = 24 * u;
        const px = Math.max(4 * u, Math.min(W - pw - 4 * u, x - pw / 2));
        const py = Math.max(4 * u, Math.min(H - ph - 4 * u, y));
        g.fillStyle = bg;
        g.beginPath();
        g.roundRect(px, py, pw, ph, ph / 2);
        g.fill();
        g.fillStyle = fg;
        g.fillText(text, px + 8 * u, py + ph / 2);
      };

      // Obstacles in this frame.
      for (const b of result.boxes.filter((bx) => bx.frame === idx + 1)) {
        const x = (b.xPct / 100) * W;
        const y = (b.yPct / 100) * H;
        const w = (b.wPct / 100) * W;
        const h = (b.hPct / 100) * H;
        g.lineWidth = 3 * u;
        g.strokeStyle = "#f59e0b";
        g.strokeRect(x, y, w, h);
        pill(x + w / 2, Math.max(0, y - 28 * u), `${b.label} · ~${b.heightM} m`, "#f59e0b", "#16181b");
      }

      // Build direction: arrow at the panel azimuth's position in this frame.
      const off = diff(result.frames[idx].headingDeg ?? 180, az);
      if (Math.abs(off) <= HALF_FOV) {
        const ax = W / 2 + (off / HALF_FOV) * (W / 2);
        const ay = H * 0.82;
        g.strokeStyle = "#23a566";
        g.fillStyle = "#23a566";
        g.lineWidth = 6 * u;
        g.beginPath();
        g.moveTo(ax, ay + 40 * u);
        g.lineTo(ax, ay - 30 * u);
        g.stroke();
        g.beginPath();
        g.moveTo(ax - 14 * u, ay - 22 * u);
        g.lineTo(ax, ay - 46 * u);
        g.lineTo(ax + 14 * u, ay - 22 * u);
        g.closePath();
        g.fill();
        pill(ax, ay - 80 * u, label, "#5ccf95", "#16181b");
      } else {
        pill(W / 2, H - 34 * u, label, "#5ccf95", "#16181b");
      }
      setReady(true);
    };
    img.src = frame.dataUrl;
  }, [result, idx, az, label]);

  async function share() {
    const c = canvasRef.current;
    if (!c) return;
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.85));
    if (!blob) return;
    const file = new File([blob], "roof-plan.jpg", { type: "image/jpeg" });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: label });
        return;
      }
    } catch {
      return; // user cancelled
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "roof-plan.jpg";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  return (
    <div className="relative overflow-hidden rounded-[24px] bg-ink">
      <canvas ref={canvasRef} className="block max-h-[38dvh] w-full object-contain" aria-label={label} />
      {ready && (
        <button type="button" onClick={() => void share()} className="btn-round absolute right-2 top-2 h-10 w-10 bg-white/90" aria-label={t(lang, "Share", "شیئر")}>
          <Share2 className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

/** Top-down sketch: house in the middle, obstacles by direction and distance, panel facing arrow. */
export function RoofDiagram({ result, lang, azimuthDeg }: { result: RoofScanResult; lang: Language; azimuthDeg?: number }) {
  const az = azimuthDeg ?? result.recommended.azimuthDeg;
  const R = 70;
  const maxD = Math.max(10, ...result.obstacles.map((o) => o.distanceM));
  const pos = (azDeg: number, r: number) => {
    const a = ((azDeg - 90) * Math.PI) / 180; // 0° = up (north)
    return { x: 90 + r * Math.cos(a), y: 90 + r * Math.sin(a) };
  };
  const tip = pos(az, 48);
  const head = (s: number) => pos(az + s, 38);
  const labels = lang === "ur" ? ["شمال", "مشرق", "جنوب", "مغرب"] : ["N", "E", "S", "W"];
  return (
    <svg viewBox="0 0 180 180" className="h-full w-full" role="img" aria-label={t(lang, "Roof plan", "چھت کا نقشہ")}>
      <circle cx="90" cy="90" r={R + 8} fill="#f4f5f7" />
      <circle cx="90" cy="90" r={R / 2} fill="none" stroke="#e6e8ec" strokeDasharray="3 3" />
      {[0, 90, 180, 270].map((d, i) => {
        const p = pos(d, R + 1);
        return (
          <text key={d} x={p.x} y={p.y} textAnchor="middle" dominantBaseline="middle" fontSize="9" fontWeight="600" fill={d === 180 ? "#23a566" : "#8b9099"}>
            {labels[i]}
          </text>
        );
      })}
      <rect x="78" y="78" width="24" height="24" rx="4" fill="#fff" stroke="#16181b" strokeWidth="1.5" />
      <line x1="90" y1="90" x2={tip.x} y2={tip.y} stroke="#23a566" strokeWidth="4" strokeLinecap="round" />
      <polygon points={`${tip.x},${tip.y} ${head(-14).x},${head(-14).y} ${head(14).x},${head(14).y}`} fill="#23a566" />
      {result.obstacles.map((o) => {
        const p = pos(o.azimuthDeg, 22 + (o.distanceM / maxD) * (R - 26));
        const r = Math.min(9, 3 + o.heightM * 1.5);
        return (
          <g key={o.id}>
            <circle cx={p.x} cy={p.y} r={r} fill="#f59e0b" fillOpacity="0.85" />
            <title>{`${o.label} · ${o.heightM} m · ${o.distanceM} m`}</title>
          </g>
        );
      })}
    </svg>
  );
}
