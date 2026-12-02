"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Compass, CheckCircle2, AlertTriangle, Smartphone, Sun } from "lucide-react";
import type { FrameMeasurement, GeoPoint, Language } from "@/contracts";
import {
  RollingTiltBuffer,
  compassHeadingFromEvent,
  isIosOrientationPermissionRequired,
  requestOrientationPermission,
  tiltFromBetaGamma,
  type OrientationPermissionState,
} from "@/sensors/orientation";
import {
  azimuthFromShadowOffset,
  getSunAlignmentGuide,
} from "@/sensors/sunAlign";

interface WelderHelperProps {
  location: GeoPoint;
  targetTiltDeg: number;
  targetAzimuthDeg: number;
  frame?: FrameMeasurement;
  onCaptureFrame: (frame: FrameMeasurement) => void;
  lang: Language;
}

export function WelderHelper({
  location,
  targetTiltDeg,
  targetAzimuthDeg,
  frame,
  onCaptureFrame,
  lang,
}: WelderHelperProps) {
  const [perm, setPerm] = useState<OrientationPermissionState>("prompt");
  const [sensorActive, setSensorActive] = useState(false);
  const [liveTilt, setLiveTilt] = useState<number>(targetTiltDeg);
  const [tiltStdDev, setTiltStdDev] = useState<number>(0);
  const [stable, setStable] = useState(false);
  const [compassHeading, setCompassHeading] = useState<number | null>(null);
  const [shadowOffsetDeg, setShadowOffsetDeg] = useState<number>(0);
  const [nowIso, setNowIso] = useState<string>("2026-12-02T07:15:00.000Z");

  const bufferRef = useRef(new RollingTiltBuffer(18));

  useEffect(() => {
    const t0 = window.setTimeout(() => setNowIso(new Date().toISOString()), 0);
    const id = window.setInterval(() => setNowIso(new Date().toISOString()), 60_000);
    return () => {
      window.clearTimeout(t0);
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (!sensorActive) return;

    const handleOrientation = (evt: DeviceOrientationEvent) => {
      const tilt = tiltFromBetaGamma(evt.beta, evt.gamma);
      if (tilt !== null) {
        const stats = bufferRef.current.push(tilt);
        setLiveTilt(stats.mean);
        setTiltStdDev(stats.stdDev);
        setStable(stats.stable);
      }
      const comp = compassHeadingFromEvent(evt);
      if (comp) {
        setCompassHeading(comp.headingDeg);
      }
    };

    window.addEventListener("deviceorientation", handleOrientation);
    return () => window.removeEventListener("deviceorientation", handleOrientation);
  }, [sensorActive]);

  const sunGuide = useMemo(
    () => getSunAlignmentGuide(location, new Date(nowIso)),
    [location, nowIso],
  );

  const shadowComputedAzimuth = useMemo(
    () => azimuthFromShadowOffset(sunGuide.shadowAzimuthDeg, shadowOffsetDeg),
    [sunGuide.shadowAzimuthDeg, shadowOffsetDeg],
  );

  const tiltDelta = Math.abs(liveTilt - targetTiltDeg);
  const tiltAligned = tiltDelta <= 1.5;

  async function enablePhoneSensors() {
    if (isIosOrientationPermissionRequired()) {
      const res = await requestOrientationPermission();
      setPerm(res);
      if (res === "granted") {
        bufferRef.current.reset();
        setSensorActive(true);
      }
    } else {
      setPerm("granted");
      bufferRef.current.reset();
      setSensorActive(true);
    }
  }

  function lockMeasurement(method: FrameMeasurement["azimuthMethod"]) {
    const az =
      method === "sun_shadow"
        ? shadowComputedAzimuth
        : method === "compass_true" || method === "compass_magnetic"
          ? compassHeading ?? targetAzimuthDeg
          : targetAzimuthDeg;

    onCaptureFrame({
      tiltDeg: Math.round(liveTilt * 10) / 10,
      tiltStdDevDeg: tiltStdDev,
      azimuthDeg: az,
      azimuthMethod: method,
      measuredAt: new Date().toISOString(),
    });
  }

  return (
    <div className="rounded-[24px] bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Smartphone className="h-4 w-4 text-green-deep" />
            {lang === "ur" ? "ویلڈر گائیڈ" : "Welder guide"}
          </h3>
        </div>

        <button
          type="button"
          onClick={sensorActive ? () => setSensorActive(false) : enablePhoneSensors}
          className={`rounded-2xl px-3 py-2 text-xs font-semibold transition ${
            sensorActive
              ? "bg-green text-ink"
              : "bg-ink text-white hover:bg-ink/90"
          }`}
        >
          {sensorActive ? "Sensor on" : "Use phone"}
        </button>
      </div>

      {perm === "denied" && (
        <div className="mt-2 rounded-2xl bg-amber-50 p-2.5 text-xs text-amber-900">
          Motion access denied — use the slider.
        </div>
      )}

      <p className="mt-3 flex items-center gap-2 rounded-2xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        {lang === "ur" ? "سٹیل پر کمپاس غلط — سایہ استعمال کریں" : "Compass is wrong near steel — use the shadow."}
      </p>

      <div className="mt-3 grid gap-3">
        {/* Live Tilt Bubble / Angle Box */}
        <div
          className={`rounded-2xl border p-4 transition ${
            tiltAligned ? "border-emerald-400 bg-emerald-50/70" : "border-line bg-soft"
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-muted">
            <span>Tilt</span>
            <span>Target {targetTiltDeg}°</span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="tabular-nums text-4xl font-semibold tracking-tight text-ink">
              {liveTilt.toFixed(1)}°
            </span>
            {tiltAligned ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                <CheckCircle2 className="h-3 w-3" /> Locked
              </span>
            ) : (
              <span className="tabular-nums text-xs font-semibold text-green-deep">
                {liveTilt < targetTiltDeg
                  ? `+${(targetTiltDeg - liveTilt).toFixed(1)}°`
                  : `−${(liveTilt - targetTiltDeg).toFixed(1)}°`}
              </span>
            )}
          </div>
          <div className="mt-1 text-[11px] text-muted">
            {sensorActive ? (stable ? `Steady (±${tiltStdDev}°)` : "Hold still on the rail…") : "Lay the phone on the rail"}
          </div>
          <input
            type="range"
            min={0}
            max={45}
            step={0.5}
            value={liveTilt}
            onChange={(e) => {
              setSensorActive(false);
              setLiveTilt(Number(e.target.value));
              setTiltStdDev(0);
              setStable(true);
            }}
            className="mt-2 w-full"
          />
          <button
            type="button"
            onClick={() => lockMeasurement("sun_shadow")}
            className="mt-2 w-full rounded-2xl bg-ink py-2 text-xs font-semibold text-white hover:bg-ink/90"
          >
            Save
          </button>
        </div>

        {/* Sun-Shadow Azimuth Helper */}
        <div className="rounded-2xl border border-line bg-soft p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-muted">
            <span className="flex items-center gap-1">
              <Sun className="h-3.5 w-3.5 text-green-deep" /> Facing (by shadow)
            </span>
            <span className="tabular-nums">Target {targetAzimuthDeg}°</span>
          </div>

          {sunGuide.usableShadow ? (
            <div className="mt-2 space-y-1.5 text-xs text-zinc-700">
              <p>
                Stick shadow now points{" "}
                <span className="tabular-nums font-semibold text-ink">{sunGuide.shadowAzimuthDeg}°</span>
              </p>
              <p className="font-semibold text-emerald-800">
                South = turn{" "}
                <span className="tabular-nums">
                  {sunGuide.offsetFromShadowToSouthDeg >= 0
                    ? `${sunGuide.offsetFromShadowToSouthDeg}° ↻`
                    : `${Math.abs(sunGuide.offsetFromShadowToSouthDeg)}° ↺`}
                </span>{" "}
                from the shadow
              </p>
            </div>
          ) : (
            <div className="mt-2 text-xs text-green-deep">
              Sun too low — try near midday.
            </div>
          )}

          <div className="mt-3">
            <label className="flex justify-between text-[11px] font-semibold text-muted">
              <span>Frame vs shadow</span>
              <span className="tabular-nums">
                = {shadowComputedAzimuth}°
              </span>
            </label>
            <input
              type="range"
              min={-180}
              max={180}
              step={1}
              value={shadowOffsetDeg}
              onChange={(e) => setShadowOffsetDeg(Number(e.target.value))}
              className="mt-1 w-full"
            />
          </div>

          {compassHeading !== null && (
            <div className="mt-2 flex items-center justify-between text-[11px] text-muted">
              <span className="flex items-center gap-1">
                <Compass className="h-3 w-3" /> Compass {compassHeading}°
              </span>
              <button
                type="button"
                onClick={() => lockMeasurement("compass_magnetic")}
                className="underline hover:text-zinc-800"
              >
                Use compass
              </button>
            </div>
          )}
        </div>
      </div>

      {frame && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
          <span className="font-semibold">
            Saved · {frame.tiltDeg}° tilt · {frame.azimuthDeg ?? "—"}° facing
          </span>
          <span className="tabular-nums text-[11px]">
            {frame.tiltStdDevDeg !== undefined ? `σ=${frame.tiltStdDevDeg}°` : ""}
          </span>
        </div>
      )}
    </div>
  );
}
