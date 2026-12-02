"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";

/* ── Formatting ─────────────────────────────── */

/** Pakistani-style money: Rs 45,000 · Rs 3.2 lakh · Rs 1.4 crore. */
export function pkr(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? "−" : "";
  if (a >= 1e7) return `${sign}Rs ${(a / 1e7).toFixed(a >= 1e8 ? 0 : 1)} crore`;
  if (a >= 1e5) return `${sign}Rs ${(a / 1e5).toFixed(a >= 1e6 ? 0 : 1)} lakh`;
  return `${sign}Rs ${Math.round(a).toLocaleString("en-PK")}`;
}

export function t(lang: "en" | "ur", en: string, ur: string) {
  return lang === "ur" ? ur : en;
}

/* ── Progress ─────────────────────────────── */

export function Progress({ value, label }: { value: number; label: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-[13px] text-ink">
        <SpinnerDots />
        <span>{label}</span>
        <span className="font-medium text-violet">{pct}%</span>
      </div>
      <div className="h-3 w-full overflow-hidden rounded-full bg-[#d9dce1]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-green transition-[width] duration-500 ease-out" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function SpinnerDots({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={`h-3.5 w-3.5 sun-rays ${className}`} aria-hidden>
      {Array.from({ length: 8 }, (_, i) => {
        const a = (Math.PI / 4) * i;
        return (
          <line key={i} x1={8 + Math.cos(a) * 3.5} y1={8 + Math.sin(a) * 3.5} x2={8 + Math.cos(a) * 7} y2={8 + Math.sin(a) * 7} stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" opacity={0.3 + (i / 8) * 0.7} />
        );
      })}
    </svg>
  );
}

export function Dots({ count, active }: { count: number; active: number }) {
  return (
    <div className="flex items-center gap-1.5 rounded-full bg-card px-3 py-2" aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={`h-1.5 w-1.5 rounded-full transition ${i === active ? "bg-ink" : i < active ? "bg-green" : "bg-[#d9dce1]"}`} />
      ))}
    </div>
  );
}

/* ── Arc gauge ─────────────────────────────── */

const ARC_START = 135; // degrees, clockwise from +x
const ARC_SWEEP = 270;

function polar(cx: number, cy: number, r: number, deg: number) {
  const a = (deg * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as const;
}
function arcPath(cx: number, cy: number, r: number, from: number, to: number) {
  const [x0, y0] = polar(cx, cy, r, from);
  const [x1, y1] = polar(cx, cy, r, to);
  const large = to - from > 180 ? 1 : 0;
  return `M${x0} ${y0} A${r} ${r} 0 ${large} 1 ${x1} ${y1}`;
}

/**
 * 270° gauge with a knob. Pass `onChange` to make it draggable (pointer + arrow keys).
 */
export function ArcGauge({
  value,
  min = 0,
  max = 1,
  step = 1,
  onChange,
  children,
  minLabel,
  maxLabel,
  ariaLabel,
}: {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange?: (v: number) => void;
  children?: ReactNode;
  minLabel?: string;
  maxLabel?: string;
  ariaLabel?: string;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const frac = Math.max(0, Math.min(1, (value - min) / (max - min || 1)));
  const end = ARC_START + ARC_SWEEP * frac;
  const [kx, ky] = polar(120, 120, 96, end);

  function fromPointer(clientX: number, clientY: number) {
    if (!onChange || !ref.current) return;
    const b = ref.current.getBoundingClientRect();
    const x = ((clientX - b.left) / b.width) * 240 - 120;
    const y = ((clientY - b.top) / b.height) * 240 - 120;
    let deg = (Math.atan2(y, x) * 180) / Math.PI;
    deg = (deg - ARC_START + 720) % 360;
    if (deg > ARC_SWEEP) deg = deg > ARC_SWEEP + 45 ? 0 : ARC_SWEEP;
    const raw = min + (deg / ARC_SWEEP) * (max - min);
    onChange(Math.round(raw / step) * step);
  }

  return (
    <div className="relative mx-auto aspect-square w-full max-w-[300px] select-none">
      <svg
        ref={ref}
        viewBox="0 0 240 240"
        className={`h-full w-full ${onChange ? "cursor-grab touch-none active:cursor-grabbing" : ""}`}
        role={onChange ? "slider" : "img"}
        aria-label={ariaLabel}
        aria-valuemin={onChange ? min : undefined}
        aria-valuemax={onChange ? max : undefined}
        aria-valuenow={onChange ? value : undefined}
        tabIndex={onChange ? 0 : undefined}
        onKeyDown={(e) => {
          if (!onChange) return;
          if (e.key === "ArrowRight" || e.key === "ArrowUp") onChange(Math.min(max, value + step));
          if (e.key === "ArrowLeft" || e.key === "ArrowDown") onChange(Math.max(min, value - step));
        }}
        onPointerDown={(e) => {
          if (!onChange) return;
          (e.target as Element).setPointerCapture?.(e.pointerId);
          fromPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (e.buttons) fromPointer(e.clientX, e.clientY);
        }}
      >
        <path d={arcPath(120, 120, 96, ARC_START, ARC_START + ARC_SWEEP)} fill="none" stroke="#dfe2e6" strokeWidth={3} strokeLinecap="round" />
        {frac > 0.002 && (
          <path d={arcPath(120, 120, 96, ARC_START, end)} fill="none" stroke="var(--green)" strokeWidth={16} strokeLinecap="round" className="transition-all duration-300" />
        )}
        <circle cx={kx} cy={ky} r={12} fill="var(--ink)" />
        <circle cx={kx} cy={ky} r={5} fill="#fff" />
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
      {minLabel && <span className="absolute bottom-[12%] left-[14%] text-xs font-medium text-ink">{minLabel}</span>}
      {maxLabel && <span className="absolute bottom-[12%] right-[14%] text-xs font-medium text-muted">{maxLabel}</span>}
    </div>
  );
}

/* ── Count-up number ─────────────────────────────── */

export function useCountUp(target: number, ms = 900) {
  const [v, setV] = useState(0);
  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      const id = requestAnimationFrame(() => setV(target));
      return () => cancelAnimationFrame(id);
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      setV(target * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

/* ── Bottom sheet ─────────────────────────────── */

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 backdrop-blur-[2px] sm:items-center no-print" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div
        className="rise max-h-[92dvh] w-full max-w-[560px] overflow-y-auto rounded-t-[32px] bg-bg px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3 sm:rounded-[32px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#cfd3d8] sm:hidden" />
        <div className="mb-4 flex items-center justify-between px-1">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="btn-round h-10 w-10" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ── Choice tile ─────────────────────────────── */

export function Tile({ on, onClick, children, className = "" }: { on: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button type="button" data-on={on} aria-pressed={on} onClick={onClick} className={`tile ${className}`}>
      {children}
    </button>
  );
}
