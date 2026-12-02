"use client";

import { useEffect, useMemo, useState } from "react";
import { Play, Pause, Sun, AlertTriangle } from "lucide-react";
import type { GeoPoint, Language, Obstacle } from "@/contracts";
import { computeShading, simulateDaySunPath } from "@/engine/shading";

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

interface SunPathVisualizerProps {
  location: GeoPoint;
  panelTiltDeg: number;
  panelAzimuthDeg: number;
  structureHeightM: number;
  obstacles: Obstacle[];
  lang: Language;
}

export function SunPathVisualizer({
  location,
  panelTiltDeg,
  panelAzimuthDeg,
  structureHeightM,
  obstacles,
  lang,
}: SunPathVisualizerProps) {
  const [monthIdx, setMonthIdx] = useState(11); // December (worst low winter sun) by default
  const [selectedHour, setSelectedHour] = useState(12);
  const [playing, setPlaying] = useState(false);

  const shading = useMemo(
    () =>
      computeShading({
        location,
        panelTiltDeg,
        panelAzimuthDeg,
        structureHeightM,
        obstacles,
        year: 2026,
      }),
    [location, panelTiltDeg, panelAzimuthDeg, structureHeightM, obstacles],
  );

  const daySamples = useMemo(
    () =>
      simulateDaySunPath({
        location,
        panelTiltDeg,
        panelAzimuthDeg,
        structureHeightM,
        obstacles,
        monthIndex: monthIdx,
        year: 2026,
      }),
    [location, panelTiltDeg, panelAzimuthDeg, structureHeightM, obstacles, monthIdx],
  );

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setSelectedHour((prev) => {
        const next = prev + 0.5;
        return next > 18.5 ? 6 : next;
      });
    }, 350);
    return () => window.clearInterval(id);
  }, [playing]);

  const activeSample = useMemo(() => {
    if (daySamples.length === 0) return null;
    return daySamples.reduce((best, cur) =>
      Math.abs(cur.hourLocal - selectedHour) < Math.abs(best.hourLocal - selectedHour) ? cur : best,
    );
  }, [daySamples, selectedHour]);

  // Polar SVG projection: center = (110, 110), horizon radius = 88, zenith = 0
  const cx = 110;
  const cy = 110;
  const maxR = 86;

  function polarToXY(azDeg: number, altDeg: number): [number, number] {
    const r = maxR * (1 - Math.min(90, Math.max(0, altDeg)) / 90);
    const rad = ((azDeg - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
  }

  const sunPathPoints = daySamples
    .map((s) => {
      const [x, y] = polarToXY(s.sunAzimuthDeg, s.sunAltitudeDeg);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const formatHour = (h: number) => {
    const hh = Math.floor(h);
    const mm = h % 1 >= 0.5 ? "30" : "00";
    return `${String(hh).padStart(2, "0")}:${mm}`;
  };

  return (
    <div className="rounded-2xl border border-[#E5E1D8] bg-white p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-[#0F1E1A]">
            <Sun className="h-4 w-4 text-amber-600" />
            {lang === "ur" ? "سورج اور سایہ سمولیٹر (SunCalc)" : "Sun-Path & Obstacle Shadow Simulator"}
          </h3>
          <p className="text-xs text-zinc-500">
            Frame height <span className="font-mono font-semibold">{structureHeightM.toFixed(1)}m</span>{" "}
            vs {obstacles.length} obstacle{obstacles.length === 1 ? "" : "s"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`rounded-full px-2.5 py-1 font-mono text-xs font-semibold ${
              shading.annualLossPct > 12
                ? "bg-red-50 text-red-700"
                : shading.annualLossPct > 4
                  ? "bg-amber-50 text-amber-800"
                  : "bg-emerald-50 text-emerald-700"
            }`}
          >
            Annual Loss: {shading.annualLossPct}% (Worst-case {shading.annualLossPctHigh}%)
          </span>
        </div>
      </div>

      <div className="mt-3 grid gap-4 md:grid-cols-[230px_1fr]">
        {/* Polar Sun Sky Dome */}
        <div className="flex flex-col items-center rounded-xl bg-[#FAF8F4] p-2">
          <svg viewBox="0 0 220 220" className="h-52 w-52 select-none">
            <circle cx={cx} cy={cy} r={maxR} fill="#FFFDF9" stroke="#E5E1D8" strokeWidth="1.5" />
            <circle cx={cx} cy={cy} r={maxR * 0.66} fill="none" stroke="#E5E1D8" strokeDasharray="3 3" />
            <circle cx={cx} cy={cy} r={maxR * 0.33} fill="none" stroke="#E5E1D8" strokeDasharray="3 3" />
            <line x1={cx} y1={cy - maxR} x2={cx} y2={cy + maxR} stroke="#EFECE4" />
            <line x1={cx - maxR} y1={cy} x2={cx + maxR} y2={cy} stroke="#EFECE4" />

            <text x={cx} y={14} textAnchor="middle" className="fill-zinc-500 text-[10px] font-bold">
              N
            </text>
            <text x={208} y={cy + 3} textAnchor="middle" className="fill-zinc-500 text-[10px] font-bold">
              E
            </text>
            <text x={cx} y={214} textAnchor="middle" className="fill-amber-700 text-[10px] font-bold">
              S
            </text>
            <text x={12} y={cy + 3} textAnchor="middle" className="fill-zinc-500 text-[10px] font-bold">
              W
            </text>

            {/* Obstacle blocking wedges */}
            {obstacles.map((obs) => {
              const netH = Math.max(0, obs.heightM - structureHeightM);
              if (netH <= 0) return null;
              const blockAlt = (Math.atan2(netH, obs.distanceM) * 180) / Math.PI;
              const startAz = obs.azimuthDeg - obs.widthDeg / 2;
              const endAz = obs.azimuthDeg + obs.widthDeg / 2;
              const steps = 8;
              const pts: string[] = [];
              for (let i = 0; i <= steps; i++) {
                const a = startAz + ((endAz - startAz) * i) / steps;
                const [x, y] = polarToXY(a, 0);
                pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
              }
              for (let i = steps; i >= 0; i--) {
                const a = startAz + ((endAz - startAz) * i) / steps;
                const [x, y] = polarToXY(a, blockAlt);
                pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
              }
              return (
                <polygon
                  key={obs.id}
                  points={pts.join(" ")}
                  fill="rgba(220, 38, 38, 0.25)"
                  stroke="rgba(185, 28, 28, 0.65)"
                  strokeWidth="1"
                />
              );
            })}

            {/* Sun arc */}
            {sunPathPoints && (
              <polyline
                fill="none"
                stroke="#F59E0B"
                strokeWidth="2.2"
                strokeLinecap="round"
                points={sunPathPoints}
              />
            )}

            {/* Shaded sun dots */}
            {daySamples
              .filter((s) => s.shaded)
              .map((s) => {
                const [x, y] = polarToXY(s.sunAzimuthDeg, s.sunAltitudeDeg);
                return <circle key={s.hourLocal} cx={x} cy={y} r={3} fill="#DC2626" />;
              })}

            {/* Panel normal indicator */}
            {(() => {
              const [px, py] = polarToXY(panelAzimuthDeg, 90 - panelTiltDeg);
              return (
                <line
                  x1={cx}
                  y1={cy}
                  x2={px}
                  y2={py}
                  stroke="#059669"
                  strokeWidth="2"
                  strokeDasharray="3 2"
                />
              );
            })()}

            {/* Active sun marker */}
            {activeSample &&
              (() => {
                const [sx, sy] = polarToXY(
                  activeSample.sunAzimuthDeg,
                  activeSample.sunAltitudeDeg,
                );
                return (
                  <g>
                    <circle
                      cx={sx}
                      cy={sy}
                      r={7}
                      fill={activeSample.shaded ? "#DC2626" : "#F59E0B"}
                      stroke="#FFFFFF"
                      strokeWidth="2"
                    />
                  </g>
                );
              })()}
          </svg>

          <div className="mt-1 flex items-center gap-3 text-[11px] text-zinc-600">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-amber-500" /> Sun
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-red-400/60" /> Shade cone
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-0.5 w-3 bg-emerald-600" /> Array
            </span>
          </div>
        </div>

        {/* Controls + Monthly Bars */}
        <div className="flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center justify-between text-xs font-semibold text-zinc-700">
              <span>Month ({MONTH_NAMES[monthIdx]})</span>
              <span className="font-mono">
                Month Shade Loss: {shading.monthlyLossPct[monthIdx]}%
              </span>
            </div>
            <div className="mt-1.5 grid grid-cols-6 gap-1 sm:grid-cols-12">
              {MONTH_NAMES.map((m, idx) => {
                const loss = shading.monthlyLossPct[idx] ?? 0;
                const active = idx === monthIdx;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMonthIdx(idx)}
                    className={`rounded-lg border px-1 py-1 text-center text-[11px] font-semibold transition ${
                      active
                        ? "border-amber-600 bg-amber-50 text-amber-900"
                        : "border-[#E5E1D8] bg-white text-zinc-600 hover:bg-zinc-50"
                    }`}
                  >
                    <div>{m}</div>
                    <div
                      className={`font-mono text-[10px] ${
                        loss > 10 ? "text-red-600" : loss > 0 ? "text-amber-700" : "text-emerald-700"
                      }`}
                    >
                      {loss}%
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F1E1A] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800"
              >
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {playing ? "Pause" : "Animate Day"}
              </button>
              <div className="font-mono text-xs font-semibold text-[#0F1E1A]">
                {formatHour(selectedHour)} PKT
                {activeSample ? (
                  <span className="ml-2 text-zinc-500">
                    Az {activeSample.sunAzimuthDeg}° · Alt {activeSample.sunAltitudeDeg}°
                  </span>
                ) : (
                  <span className="ml-2 text-zinc-500">Below horizon</span>
                )}
              </div>
            </div>

            <input
              type="range"
              min={6}
              max={18.5}
              step={0.5}
              value={selectedHour}
              onChange={(e) => {
                setPlaying(false);
                setSelectedHour(Number(e.target.value));
              }}
              className="mt-2.5 w-full accent-amber-600"
            />

            {activeSample?.shaded ? (
              <div className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-red-700">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Shaded at {formatHour(selectedHour)} by &ldquo;{activeSample.blockedByLabel}&rdquo;.
                Raise L2/girder frame height or move array away from obstacle.
              </div>
            ) : (
              <div className="mt-2 text-xs text-emerald-800">
                {activeSample
                  ? `Clear direct sun at ${formatHour(selectedHour)} PKT.`
                  : "Sun below horizon at this hour."}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
