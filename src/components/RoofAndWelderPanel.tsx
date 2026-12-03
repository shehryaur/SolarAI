"use client";

import { useEffect, useState } from "react";
import { MapPin, Ruler, Plus, Trash2, Compass, SunMedium, Smartphone } from "lucide-react";
import type {
  FrameMeasurement,
  GeoPoint,
  HeightMeasurement,
  Language,
  Obstacle,
  RoofType,
  SolarResource,
} from "@/contracts";
import { estimateHeight, pacesToMetres } from "@/sensors/heightTrig";
import {
  isIosOrientationPermissionRequired,
  requestOrientationPermission,
  sightAngleFromPortraitBeta,
} from "@/sensors/orientation";
import { recommendedPanelTiltDeg } from "@/sensors/sunAlign";
import { SunPathVisualizer } from "./SunPathVisualizer";
import { WelderHelper } from "./WelderHelper";

interface RoofAndWelderPanelProps {
  location?: GeoPoint;
  city?: string;
  roofType: RoofType;
  panelTiltDeg: number;
  panelAzimuthDeg: number;
  structureHeightM: number;
  obstacles: Obstacle[];
  frame?: FrameMeasurement;
  lang: Language;
  onUpdateSite: (patch: {
    location?: GeoPoint;
    city?: string;
    roofType?: RoofType;
    panelTiltDeg?: number;
    panelAzimuthDeg?: number;
    structureHeightM?: number;
  }) => void;
  onObstaclesChange: (obs: Obstacle[]) => void;
  onCaptureFrame: (frame: FrameMeasurement) => void;
}

export function RoofAndWelderPanel({
  location,
  city,
  roofType,
  panelTiltDeg,
  panelAzimuthDeg,
  structureHeightM,
  obstacles,
  frame,
  lang,
  onUpdateSite,
  onObstaclesChange,
  onCaptureFrame,
}: RoofAndWelderPanelProps) {
  const [gpsStatus, setGpsStatus] = useState<string>("");
  const [solarPreview, setSolarPreview] = useState<SolarResource | null>(null);
  const [loadedSolarKey, setLoadedSolarKey] = useState<string>("");
  const solarRequestKey = location
    ? `${location.lat},${location.lng},${panelTiltDeg},${panelAzimuthDeg}`
    : "";
  const loadingSolar = !!location && loadedSolarKey !== solarRequestKey;

  // Obstacle builder state
  const [obsLabel, setObsLabel] = useState("");
  const [obsMethod, setObsMethod] = useState<HeightMeasurement["method"]>("dual_angle");
  const [obsAzimuth, setObsAzimuth] = useState(195);
  const [obsWidth, setObsWidth] = useState(40);
  const [eyeHeightM, setEyeHeightM] = useState(1.55);
  const [betaDeg, setBetaDeg] = useState(16);
  const [alphaDeg, setAlphaDeg] = useState(28);
  const [pacedSteps, setPacedSteps] = useState(8);
  const [manualHeight, setManualHeight] = useState(3.2);
  const [manualDist, setManualDist] = useState(6);

  // Live portrait sighting for obstacle angles
  const [liveSightAngle, setLiveSightAngle] = useState<number | null>(null);
  const [sightActive, setSightActive] = useState(false);

  useEffect(() => {
    if (!location) return;
    let active = true;
    fetch(
      `/api/solar?lat=${location.lat}&lng=${location.lng}&tilt=${panelTiltDeg}&azimuth=${panelAzimuthDeg}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: SolarResource | null) => {
        if (active && data) setSolarPreview(data);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadedSolarKey(solarRequestKey);
      });
    return () => {
      active = false;
    };
  }, [location, panelTiltDeg, panelAzimuthDeg, solarRequestKey]);

  useEffect(() => {
    if (!sightActive) return;
    const onOrient = (e: DeviceOrientationEvent) => {
      const ang = sightAngleFromPortraitBeta(e.beta);
      if (ang !== null) setLiveSightAngle(ang);
    };
    window.addEventListener("deviceorientation", onOrient);
    return () => window.removeEventListener("deviceorientation", onOrient);
  }, [sightActive]);

  function detectGps() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsStatus("Geolocation unsupported on this browser.");
      return;
    }
    setGpsStatus("Getting rooftop GPS...");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const nextLoc: GeoPoint = {
          lat: Math.round(pos.coords.latitude * 10000) / 10000,
          lng: Math.round(pos.coords.longitude * 10000) / 10000,
          accuracyM: Math.round(pos.coords.accuracy),
        };
        const recTilt = recommendedPanelTiltDeg(nextLoc.lat);
        let resolvedCity: string | undefined;
        try {
          const r = await fetch(`/api/geocode?lat=${nextLoc.lat}&lng=${nextLoc.lng}`);
          if (r.ok) {
            const g = (await r.json()) as { city?: string | null };
            if (g.city) resolvedCity = g.city;
          }
        } catch {
          // Non-fatal
        }
        onUpdateSite({ location: nextLoc, city: resolvedCity, panelTiltDeg: recTilt });
        setGpsStatus(`Locked (±${Math.round(pos.coords.accuracy)}m)`);
      },
      (err) => {
        setGpsStatus(
          err.code === 1
            ? "Location permission denied — please allow location access in browser settings."
            : `GPS unavailable (${err.message}).`,
        );
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  async function toggleSightSensor() {
    if (sightActive) {
      setSightActive(false);
      return;
    }
    if (isIosOrientationPermissionRequired()) {
      const perm = await requestOrientationPermission();
      if (perm !== "granted") {
        setGpsStatus("Motion permission denied; adjust angle sliders manually.");
        return;
      }
    }
    setSightActive(true);
  }

  const measurementDraft: HeightMeasurement =
    obsMethod === "dual_angle"
      ? {
          method: "dual_angle",
          eyeHeightM,
          angleToBaseDeg: betaDeg,
          angleToTopDeg: alphaDeg,
        }
      : obsMethod === "paced_distance"
        ? {
            method: "paced_distance",
            eyeHeightM,
            distanceM: pacesToMetres(pacedSteps),
            angleToTopDeg: alphaDeg,
          }
        : {
            method: "manual",
            distanceM: manualDist,
            heightM: manualHeight,
          };

  const previewTrig = estimateHeight(measurementDraft);

  function addObstacle() {
    const newObs: Obstacle = {
      id: `obs-${Date.now().toString(36)}`,
      label: obsLabel.trim() || "Roof obstacle",
      azimuthDeg: obsAzimuth,
      widthDeg: obsWidth,
      distanceM: previewTrig.distanceM,
      heightM: previewTrig.heightM,
      heightRangeM: previewTrig.heightRangeM,
      measurement: measurementDraft,
    };
    onObstaclesChange([...obstacles, newObs]);
  }

  return (
    <div className="space-y-4">
      {/* GPS + NASA Solar Resource */}
      <div className="rounded-[24px] bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <MapPin className="h-4 w-4 text-green-deep" />
              {lang === "ur" ? "لائیو مقام" : "Tracked location"}
            </h3>
            <p className="text-xs text-muted">
              {location
                ? `${city ? `${city} · ` : ""}${location.lat.toFixed(4)}, ${location.lng.toFixed(4)}${location.accuracyM ? ` (±${location.accuracyM}m)` : ""}`
                : lang === "ur"
                  ? "لوکیشن کی اجازت درکار ہے"
                  : "Location permission needed to load live sun data"}
              {gpsStatus ? ` · ${gpsStatus}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={detectGps}
            className="inline-flex items-center gap-1.5 rounded-2xl bg-ink px-3 py-2 text-xs font-semibold text-white hover:bg-ink/90"
          >
            <MapPin className="h-3.5 w-3.5" />
            {location ? "Refresh GPS" : "Allow Location"}
          </button>
        </div>

        {/* Live Solar Resource badge */}
        <div className="mt-3 rounded-2xl border border-line bg-soft p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700">
              <SunMedium className="h-4 w-4 text-green-deep" />
              {!location
                ? "Allow location to fetch NASA POWER sun hours"
                : loadingSolar
                  ? "Loading sun data…"
                  : solarPreview
                    ? `${solarPreview.annualAvgPeakSunHours} sun-hours / day (${solarPreview.source.replace(/_/g, " ")})`
                    : ""}
            </span>
          </div>
          {solarPreview && (
            <div className="mt-2 grid grid-cols-12 gap-1 items-end h-14">
              {solarPreview.monthlyPeakSunHours.map((val, i) => (
                <div key={i} className="flex flex-col items-center gap-0.5">
                  <div
                    className="w-full rounded-t bg-green"
                    style={{ height: `${Math.min(40, Math.max(8, val * 5))}px` }}
                    title={`Month ${i + 1}: ${val} kWh/m²/day`}
                  />
                  <span className="tabular-nums text-[9px] text-muted">{i + 1}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Roof structure height & tilt controls */}
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div>
            <label className="block text-[11px] font-semibold uppercase text-muted">
              Roof
            </label>
            <select
              value={roofType}
              onChange={(e) => onUpdateSite({ roofType: e.target.value as RoofType })}
              className="mt-1 w-full rounded-2xl border border-line bg-soft px-2.5 py-2 text-xs font-semibold"
            >
              <option value="rcc_flat">Flat roof</option>
              <option value="tin_sloped">Sloped / tin</option>
              <option value="other">Other</option>
            </select>
          </div>

          <div>
            <label className="flex justify-between text-[11px] font-semibold uppercase text-muted">
              <span>Frame height</span>
              <span className="tabular-nums text-green-deep">{structureHeightM.toFixed(1)} m</span>
            </label>
            <input
              type="range"
              min={0.3}
              max={3.0}
              step={0.1}
              value={structureHeightM}
              onChange={(e) => onUpdateSite({ structureHeightM: Number(e.target.value) })}
              className="mt-2 w-full"
            />
          </div>

          <div>
            <label className="flex justify-between text-[11px] font-semibold uppercase text-muted">
              <span>Tilt / facing</span>
              <span className="tabular-nums text-green-deep">
                {panelTiltDeg}° / {panelAzimuthDeg}°
              </span>
            </label>
            <div className="mt-1 flex gap-2">
              <input
                type="number"
                min={0}
                max={55}
                value={panelTiltDeg}
                onChange={(e) => onUpdateSite({ panelTiltDeg: Number(e.target.value) || 0 })}
                className="w-1/2 rounded-2xl border border-line bg-soft px-2 py-1.5 tabular-nums text-xs"
                aria-label="Panel tilt degrees"
              />
              <input
                type="number"
                min={0}
                max={359}
                value={panelAzimuthDeg}
                onChange={(e) => onUpdateSite({ panelAzimuthDeg: Number(e.target.value) || 180 })}
                className="w-1/2 rounded-2xl border border-line bg-soft px-2 py-1.5 tabular-nums text-xs"
                aria-label="Panel azimuth degrees"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Obstacle Height Estimator (Dual-Angle Phone Trig) */}
      <div className="rounded-[24px] bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Ruler className="h-4 w-4 text-green-deep" />
              {lang === "ur" ? "رکاوٹ شامل کریں" : "Add an obstacle"}
            </h3>
          </div>
          <button
            type="button"
            onClick={toggleSightSensor}
            className={`inline-flex items-center gap-1.5 rounded-2xl px-3 py-1.5 text-xs font-semibold ${
              sightActive
                ? "bg-green text-ink"
                : "border border-line bg-soft text-ink"
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" />
            {sightActive ? `${liveSightAngle ?? 0}°` : "Use phone"}
          </button>
        </div>

        {/* Method Tabs */}
        <div className="mt-3 flex flex-wrap gap-2">
          {(
            [
              ["dual_angle", "Two angles"],
              ["paced_distance", "Steps"],
              ["manual", "Manual"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setObsMethod(id)}
              className={`rounded-2xl border px-3 py-1.5 text-xs font-semibold ${
                obsMethod === id
                  ? "border-green bg-green text-ink"
                  : "border-line bg-white text-muted"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div>
            <label className="text-[11px] font-semibold text-muted">Name</label>
            <input
              type="text"
              value={obsLabel}
              placeholder="Wall, tank, tree…"
              onChange={(e) => setObsLabel(e.target.value)}
              className="mt-1 w-full rounded-2xl border border-line bg-soft px-2.5 py-2 text-xs"
            />
          </div>
          <div>
            <label className="flex justify-between text-[11px] font-semibold text-muted">
              <span className="flex items-center gap-1">
                <Compass className="h-3 w-3" /> Direction
              </span>
              <span className="tabular-nums">{obsAzimuth}°</span>
            </label>
            <input
              type="range"
              min={0}
              max={359}
              value={obsAzimuth}
              onChange={(e) => setObsAzimuth(Number(e.target.value))}
              className="mt-2 w-full"
            />
          </div>
          <div>
            <label className="flex justify-between text-[11px] font-semibold text-muted">
              <span>Width</span>
              <span className="tabular-nums">{obsWidth}°</span>
            </label>
            <input
              type="range"
              min={10}
              max={150}
              value={obsWidth}
              onChange={(e) => setObsWidth(Number(e.target.value))}
              className="mt-2 w-full"
            />
          </div>
        </div>

        {obsMethod === "dual_angle" && (
          <div className="mt-3 grid gap-3 rounded-2xl bg-soft p-3 sm:grid-cols-3">
            <div>
              <label className="text-[11px] font-semibold text-muted">
                Eye height (m)
              </label>
              <input
                type="number"
                step="0.05"
                min="0.5"
                max="2.2"
                value={eyeHeightM}
                onChange={(e) => setEyeHeightM(Number(e.target.value) || 1.5)}
                className="mt-1 w-full rounded-lg border border-line bg-white px-2.5 py-1.5 tabular-nums text-xs"
              />
            </div>
            <div>
              <div className="flex items-center justify-between text-[11px] font-semibold text-muted">
                <span>Base {betaDeg}°</span>
                {sightActive && liveSightAngle !== null && (
                  <button
                    type="button"
                    onClick={() => setBetaDeg(Math.max(1, Math.round(Math.abs(liveSightAngle))))}
                    className="rounded bg-green px-2 py-0.5 text-[10px] text-ink"
                  >
                    Set
                  </button>
                )}
              </div>
              <input
                type="range"
                min={2}
                max={60}
                value={betaDeg}
                onChange={(e) => setBetaDeg(Number(e.target.value))}
                className="mt-2 w-full"
              />
            </div>
            <div>
              <div className="flex items-center justify-between text-[11px] font-semibold text-muted">
                <span>Top {alphaDeg}°</span>
                {sightActive && liveSightAngle !== null && (
                  <button
                    type="button"
                    onClick={() => setAlphaDeg(Math.round(liveSightAngle))}
                    className="rounded bg-ink px-2 py-0.5 text-[10px] text-white"
                  >
                    Set
                  </button>
                )}
              </div>
              <input
                type="range"
                min={-15}
                max={70}
                value={alphaDeg}
                onChange={(e) => setAlphaDeg(Number(e.target.value))}
                className="mt-2 w-full"
              />
            </div>
          </div>
        )}

        {obsMethod === "paced_distance" && (
          <div className="mt-3 grid gap-3 rounded-2xl bg-soft p-3 sm:grid-cols-2">
            <div>
              <label className="text-[11px] font-semibold text-muted">
                Steps: {pacedSteps} (≈ {pacesToMetres(pacedSteps)} m)
              </label>
              <input
                type="range"
                min={2}
                max={40}
                value={pacedSteps}
                onChange={(e) => setPacedSteps(Number(e.target.value))}
                className="mt-2 w-full"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-muted">
                Top {alphaDeg}°
              </label>
              <input
                type="range"
                min={-10}
                max={70}
                value={alphaDeg}
                onChange={(e) => setAlphaDeg(Number(e.target.value))}
                className="mt-2 w-full"
              />
            </div>
          </div>
        )}

        {obsMethod === "manual" && (
          <div className="mt-3 grid gap-3 rounded-2xl bg-soft p-3 sm:grid-cols-2">
            <div>
              <label className="text-[11px] font-semibold text-muted">Distance (m)</label>
              <input
                type="number"
                step="0.5"
                min="0.5"
                value={manualDist}
                onChange={(e) => setManualDist(Number(e.target.value) || 1)}
                className="mt-1 w-full rounded-lg border border-line bg-white px-2.5 py-1.5 tabular-nums text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-muted">Height (m)</label>
              <input
                type="number"
                step="0.2"
                min="0.2"
                value={manualHeight}
                onChange={(e) => setManualHeight(Number(e.target.value) || 1)}
                className="mt-1 w-full rounded-lg border border-line bg-white px-2.5 py-1.5 tabular-nums text-xs"
              />
            </div>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50/70 px-3 py-2">
          <div className="tabular-nums text-xs text-ink">
            <strong>{previewTrig.heightM} m</strong> tall · {previewTrig.distanceM} m away{" "}
            <span className="text-muted">
              ({previewTrig.heightRangeM[0]}–{previewTrig.heightRangeM[1]} m)
            </span>
          </div>
          <button
            type="button"
            onClick={addObstacle}
            className="inline-flex items-center gap-1 rounded-2xl bg-green px-4 py-2 text-xs font-semibold text-ink"
          >
            <Plus className="h-3.5 w-3.5" /> Add
          </button>
        </div>

        {/* Existing Obstacles List */}
        {obstacles.length > 0 && (
          <div className="mt-3 space-y-1.5">
            {obstacles.map((o) => (
              <div
                key={o.id}
                className="flex items-center justify-between rounded-2xl border border-line bg-soft px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-semibold text-ink">{o.label}</span>{" "}
                  <span className="tabular-nums text-muted">
                    · {o.heightM}m ({o.heightRangeM[0]}–{o.heightRangeM[1]}m) @ {o.distanceM}m, Az{" "}
                    {o.azimuthDeg}° (width {o.widthDeg}°)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onObstaclesChange(obstacles.filter((x) => x.id !== o.id))}
                  className="rounded-lg p-1 text-muted hover:bg-red-50 hover:text-red-600"
                  aria-label="Remove obstacle"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {location ? (
        <>
          {/* SunCalc Shadow Simulator */}
          <SunPathVisualizer
            location={location}
            panelTiltDeg={panelTiltDeg}
            panelAzimuthDeg={panelAzimuthDeg}
            structureHeightM={structureHeightM}
            obstacles={obstacles}
            lang={lang}
          />

          {/* Welder Tilt & Sun-Shadow Alignment */}
          <WelderHelper
            location={location}
            targetTiltDeg={panelTiltDeg}
            targetAzimuthDeg={panelAzimuthDeg}
            frame={frame}
            onCaptureFrame={onCaptureFrame}
            lang={lang}
          />
        </>
      ) : (
        <div className="rounded-[24px] border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
          {lang === "ur"
            ? "سورج کا راستہ اور فریم زاویہ دیکھنے کے لیے اوپر سے لائیو لوکیشن کی اجازت دیں۔"
            : "Allow location access above to compute your live sun-path shadow chart and frame alignment."}
        </div>
      )}
    </div>
  );
}
