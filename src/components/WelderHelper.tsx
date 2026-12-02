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
  getSteelFrameCompassWarning,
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
  const warning = getSteelFrameCompassWarning();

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
    <div className="rounded-2xl border border-[#E5E1D8] bg-white p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-[#0F1E1A]">
            <Smartphone className="h-4 w-4 text-amber-600" />
            {lang === "ur"
              ? "ویلڈر فریم ٹلٹ اور سمت مددگار"
              : "Welder Frame Tilt & Sun-Shadow Alignment"}
          </h3>
          <p className="text-xs text-zinc-500">
            Lay phone flat on the welded GI rail for tilt; use stick shadow for true South.
          </p>
        </div>

        <button
          type="button"
          onClick={sensorActive ? () => setSensorActive(false) : enablePhoneSensors}
          className={`rounded-xl px-3 py-2 text-xs font-bold transition ${
            sensorActive
              ? "bg-emerald-600 text-white hover:bg-emerald-700"
              : "bg-[#0F1E1A] text-white hover:bg-zinc-800"
          }`}
        >
          {sensorActive ? "Phone Sensors Active" : "Enable Phone Gyroscope"}
        </button>
      </div>

      {perm === "denied" && (
        <div className="mt-2 rounded-xl bg-amber-50 p-2.5 text-xs text-amber-900">
          Motion sensor permission denied (HTTPS required on iOS Safari). Use the manual tilt
          slider below to test or enter the frame angle.
        </div>
      )}

      {/* Steel frame magnetic compass warning */}
      <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-950">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <div>
          <p className="font-semibold">{warning.en}</p>
          {lang === "ur" && <p className="font-urdu mt-1 text-right">{warning.ur}</p>}
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {/* Live Tilt Bubble / Angle Box */}
        <div
          className={`rounded-xl border p-4 transition ${
            tiltAligned ? "border-emerald-400 bg-emerald-50/70" : "border-[#E5E1D8] bg-[#FAF8F4]"
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-zinc-600">
            <span>FRAME TILT</span>
            <span>Target: {targetTiltDeg}°</span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-4xl font-extrabold tracking-tight text-[#0F1E1A]">
              {liveTilt.toFixed(1)}°
            </span>
            {tiltAligned ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-bold text-white">
                <CheckCircle2 className="h-3 w-3" /> Welder Lock
              </span>
            ) : (
              <span className="font-mono text-xs font-semibold text-amber-700">
                {liveTilt < targetTiltDeg
                  ? `Raise +${(targetTiltDeg - liveTilt).toFixed(1)}°`
                  : `Lower -${(liveTilt - targetTiltDeg).toFixed(1)}°`}
              </span>
            )}
          </div>
          <div className="mt-1 text-[11px] text-zinc-500">
            {sensorActive
              ? stable
                ? `Stable reading (σ = ${tiltStdDev}°)`
                : "Hold phone still on rail..."
              : "Desktop/stage demo slider:"}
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
            className="mt-2 w-full accent-emerald-600"
          />
          <button
            type="button"
            onClick={() => lockMeasurement("sun_shadow")}
            className="mt-2 w-full rounded-xl bg-[#0F1E1A] py-2 text-xs font-bold text-white hover:bg-zinc-800"
          >
            Save Frame Tilt & Sun-Shadow Angle
          </button>
        </div>

        {/* Sun-Shadow Azimuth Helper */}
        <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-zinc-600">
            <span className="flex items-center gap-1">
              <Sun className="h-3.5 w-3.5 text-amber-600" /> SUN-SHADOW TRUE SOUTH
            </span>
            <span className="font-mono">Target: {targetAzimuthDeg}°</span>
          </div>

          {sunGuide.usableShadow ? (
            <div className="mt-2 space-y-1.5 text-xs text-zinc-700">
              <p>
                Right now, a vertical stick&apos;s shadow points toward{" "}
                <span className="font-mono font-bold text-[#0F1E1A]">
                  {sunGuide.shadowAzimuthDeg}°
                </span>{" "}
                (Sun alt {sunGuide.sunAltitudeDeg}°).
              </p>
              <p className="font-semibold text-emerald-800">
                Turn{" "}
                <span className="font-mono">
                  {sunGuide.offsetFromShadowToSouthDeg >= 0
                    ? `${sunGuide.offsetFromShadowToSouthDeg}° clockwise`
                    : `${Math.abs(sunGuide.offsetFromShadowToSouthDeg)}° counter-clockwise`}
                </span>{" "}
                from the shadow line for true South (180°).
              </p>
            </div>
          ) : (
            <div className="mt-2 text-xs text-amber-800">
              Sun is currently near/below horizon ({sunGuide.sunAltitudeDeg}°). Use midday shadow or
              step 2m away from steel with compass{compassHeading !== null ? ` (${compassHeading}°)` : ""}.
            </div>
          )}

          <div className="mt-3">
            <label className="flex justify-between text-[11px] font-semibold text-zinc-600">
              <span>Frame offset from shadow</span>
              <span className="font-mono">
                Result Azimuth: {shadowComputedAzimuth}°
              </span>
            </label>
            <input
              type="range"
              min={-180}
              max={180}
              step={1}
              value={shadowOffsetDeg}
              onChange={(e) => setShadowOffsetDeg(Number(e.target.value))}
              className="mt-1 w-full accent-amber-600"
            />
          </div>

          {compassHeading !== null && (
            <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-500">
              <span className="flex items-center gap-1">
                <Compass className="h-3 w-3" /> Raw phone compass: {compassHeading}°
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
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
          <span className="font-semibold">
            Saved Frame Check: Tilt {frame.tiltDeg}° · Azimuth {frame.azimuthDeg ?? "—"}° (
            {frame.azimuthMethod})
          </span>
          <span className="font-mono text-[11px]">
            {frame.tiltStdDevDeg !== undefined ? `σ=${frame.tiltStdDevDeg}°` : ""}
          </span>
        </div>
      )}
    </div>
  );
}
