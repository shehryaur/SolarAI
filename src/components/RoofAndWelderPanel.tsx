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

const PAK_CITIES: Array<{ name: string; lat: number; lng: number }> = [
  { name: "Islamabad", lat: 33.6844, lng: 73.0479 },
  { name: "Lahore", lat: 31.5204, lng: 74.3587 },
  { name: "Karachi", lat: 24.8607, lng: 67.0011 },
  { name: "Multan", lat: 30.1575, lng: 71.5249 },
  { name: "Peshawar", lat: 34.0151, lng: 71.5249 },
  { name: "Quetta", lat: 30.1798, lng: 66.975 },
];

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
  const effectiveLocation: GeoPoint = location ?? { lat: 33.6844, lng: 73.0479 };
  const [gpsStatus, setGpsStatus] = useState<string>("");
  const [solarPreview, setSolarPreview] = useState<SolarResource | null>(null);
  const [loadedSolarKey, setLoadedSolarKey] = useState<string>("");
  const solarRequestKey = `${effectiveLocation.lat},${effectiveLocation.lng},${panelTiltDeg},${panelAzimuthDeg}`;
  const loadingSolar = loadedSolarKey !== solarRequestKey;

  // Obstacle builder state
  const [obsLabel, setObsLabel] = useState("Neighbour 2nd-floor wall");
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
    let active = true;
    fetch(
      `/api/solar?lat=${effectiveLocation.lat}&lng=${effectiveLocation.lng}&tilt=${panelTiltDeg}&azimuth=${panelAzimuthDeg}`,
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
  }, [effectiveLocation.lat, effectiveLocation.lng, panelTiltDeg, panelAzimuthDeg, solarRequestKey]);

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
      setGpsStatus("Geolocation unsupported on this browser — pick a city below.");
      return;
    }
    setGpsStatus("Getting rooftop GPS...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLoc: GeoPoint = {
          lat: Math.round(pos.coords.latitude * 10000) / 10000,
          lng: Math.round(pos.coords.longitude * 10000) / 10000,
          accuracyM: Math.round(pos.coords.accuracy),
        };
        const recTilt = recommendedPanelTiltDeg(nextLoc.lat);
        onUpdateSite({ location: nextLoc, city: "GPS Location", panelTiltDeg: recTilt });
        setGpsStatus(`Locked (±${Math.round(pos.coords.accuracy)}m)`);
      },
      (err) => {
        setGpsStatus(`GPS unavailable (${err.message})${city ? ` — using ${city}.` : " — please pick a city below."}`);
      },
      { enableHighAccuracy: true, timeout: 6000 },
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
      <div className="rounded-2xl border border-[#E5E1D8] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[#0F1E1A]">
              <MapPin className="h-4 w-4 text-amber-600" />
              {lang === "ur" ? "مقام، جی پی ایس اور شمسی دھوپ" : "Rooftop GPS & NASA Solar Resource"}
            </h3>
            <p className="font-mono text-xs text-zinc-500">
              {city && location
                ? `${city} (${location.lat.toFixed(4)}, ${location.lng.toFixed(4)})`
                : "City not set — tap Use My GPS or pick a city below (previewing Islamabad)"}
              {gpsStatus ? ` · ${gpsStatus}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={detectGps}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F1E1A] px-3 py-2 text-xs font-bold text-white hover:bg-zinc-800"
          >
            <MapPin className="h-3.5 w-3.5" />
            Use My GPS
          </button>
        </div>

        {/* City presets */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {PAK_CITIES.map((c) => (
            <button
              key={c.name}
              type="button"
              onClick={() =>
                onUpdateSite({
                  city: c.name,
                  location: { lat: c.lat, lng: c.lng },
                  panelTiltDeg: recommendedPanelTiltDeg(c.lat),
                })
              }
              className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                city === c.name
                  ? "border-amber-600 bg-amber-50 text-amber-900"
                  : "border-[#E5E1D8] bg-[#FAF8F4] text-zinc-700 hover:bg-zinc-100"
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>

        {/* Live Solar Resource badge */}
        <div className="mt-3 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700">
              <SunMedium className="h-4 w-4 text-amber-600" />
              {loadingSolar
                ? "Fetching NASA POWER climatology..."
                : solarPreview
                  ? `Avg Peak Sun Hours: ${solarPreview.annualAvgPeakSunHours} kWh/m²/day (${solarPreview.plane}, tilt ${solarPreview.tiltDeg ?? 0}°)`
                  : "Solar data ready"}
            </span>
            {solarPreview && (
              <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-600 border border-[#E5E1D8]">
                source: {solarPreview.source}
              </span>
            )}
          </div>
          {solarPreview && (
            <div className="mt-2 grid grid-cols-12 gap-1 items-end h-14">
              {solarPreview.monthlyPeakSunHours.map((val, i) => (
                <div key={i} className="flex flex-col items-center gap-0.5">
                  <div
                    className="w-full rounded-t bg-amber-500/85"
                    style={{ height: `${Math.min(40, Math.max(8, val * 5))}px` }}
                    title={`Month ${i + 1}: ${val} kWh/m²/day`}
                  />
                  <span className="font-mono text-[9px] text-zinc-500">{i + 1}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Roof structure height & tilt controls */}
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div>
            <label className="block text-[11px] font-semibold uppercase text-zinc-600">
              Roof Type
            </label>
            <select
              value={roofType}
              onChange={(e) => onUpdateSite({ roofType: e.target.value as RoofType })}
              className="mt-1 w-full rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] px-2.5 py-2 text-xs font-semibold"
            >
              <option value="rcc_flat">RCC Flat Roof (چت)</option>
              <option value="tin_sloped">Tin / Sloped Shed</option>
              <option value="other">Other</option>
            </select>
          </div>

          <div>
            <label className="flex justify-between text-[11px] font-semibold uppercase text-zinc-600">
              <span>Structure Height</span>
              <span className="font-mono text-amber-700">{structureHeightM.toFixed(1)} m</span>
            </label>
            <input
              type="range"
              min={0.3}
              max={3.0}
              step={0.1}
              value={structureHeightM}
              onChange={(e) => onUpdateSite({ structureHeightM: Number(e.target.value) })}
              className="mt-2 w-full accent-amber-600"
            />
            <div className="flex justify-between text-[10px] text-zinc-500">
              <span>0.3m L2 Low</span>
              <span>1.8m+ Elevated Girder</span>
            </div>
          </div>

          <div>
            <label className="flex justify-between text-[11px] font-semibold uppercase text-zinc-600">
              <span>Panel Tilt / Azimuth</span>
              <span className="font-mono text-amber-700">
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
                className="w-1/2 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] px-2 py-1.5 font-mono text-xs"
                aria-label="Panel tilt degrees"
              />
              <input
                type="number"
                min={0}
                max={359}
                value={panelAzimuthDeg}
                onChange={(e) => onUpdateSite({ panelAzimuthDeg: Number(e.target.value) || 180 })}
                className="w-1/2 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] px-2 py-1.5 font-mono text-xs"
                aria-label="Panel azimuth degrees"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Obstacle Height Estimator (Dual-Angle Phone Trig) */}
      <div className="rounded-2xl border border-[#E5E1D8] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[#0F1E1A]">
              <Ruler className="h-4 w-4 text-amber-600" />
              {lang === "ur"
                ? "رکاوٹ کی اونچائی کا اندازہ (فون سینسر)"
                : "Obstacle Height Estimator (Dual-Angle Phone Trig)"}
            </h3>
            <p className="text-xs text-zinc-500">
              Point phone at obstacle base &amp; top to compute height ± uncertainty range.
            </p>
          </div>
          <button
            type="button"
            onClick={toggleSightSensor}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold ${
              sightActive
                ? "bg-emerald-600 text-white"
                : "border border-[#E5E1D8] bg-[#FAF8F4] text-[#0F1E1A]"
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" />
            {sightActive ? `Sight: ${liveSightAngle ?? 0}°` : "Use Live Phone Sight"}
          </button>
        </div>

        {/* Method Tabs */}
        <div className="mt-3 flex flex-wrap gap-2">
          {(
            [
              ["dual_angle", "Dual-Angle Trig (β & α)"],
              ["paced_distance", "Paced Steps + Top Angle"],
              ["manual", "Manual Height & Distance"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setObsMethod(id)}
              className={`rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                obsMethod === id
                  ? "border-amber-600 bg-amber-50 text-amber-950"
                  : "border-[#E5E1D8] bg-white text-zinc-600"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div>
            <label className="text-[11px] font-semibold text-zinc-600">Obstacle Label</label>
            <input
              type="text"
              value={obsLabel}
              onChange={(e) => setObsLabel(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] px-2.5 py-2 text-xs"
            />
          </div>
          <div>
            <label className="flex justify-between text-[11px] font-semibold text-zinc-600">
              <span className="flex items-center gap-1">
                <Compass className="h-3 w-3" /> Direction (Azimuth)
              </span>
              <span className="font-mono">{obsAzimuth}°</span>
            </label>
            <input
              type="range"
              min={0}
              max={359}
              value={obsAzimuth}
              onChange={(e) => setObsAzimuth(Number(e.target.value))}
              className="mt-2 w-full accent-amber-600"
            />
          </div>
          <div>
            <label className="flex justify-between text-[11px] font-semibold text-zinc-600">
              <span>Angular Width</span>
              <span className="font-mono">{obsWidth}°</span>
            </label>
            <input
              type="range"
              min={10}
              max={150}
              value={obsWidth}
              onChange={(e) => setObsWidth(Number(e.target.value))}
              className="mt-2 w-full accent-amber-600"
            />
          </div>
        </div>

        {obsMethod === "dual_angle" && (
          <div className="mt-3 grid gap-3 rounded-xl bg-[#FAF8F4] p-3 sm:grid-cols-3">
            <div>
              <label className="text-[11px] font-semibold text-zinc-600">
                Phone Eye Height H (m)
              </label>
              <input
                type="number"
                step="0.05"
                min="0.5"
                max="2.2"
                value={eyeHeightM}
                onChange={(e) => setEyeHeightM(Number(e.target.value) || 1.5)}
                className="mt-1 w-full rounded-lg border border-[#E5E1D8] bg-white px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-600">
                <span>Base Dip β ({betaDeg}°)</span>
                {sightActive && liveSightAngle !== null && (
                  <button
                    type="button"
                    onClick={() => setBetaDeg(Math.max(1, Math.round(Math.abs(liveSightAngle))))}
                    className="rounded bg-amber-600 px-1.5 py-0.5 text-[10px] text-white"
                  >
                    Tap Base
                  </button>
                )}
              </div>
              <input
                type="range"
                min={2}
                max={60}
                value={betaDeg}
                onChange={(e) => setBetaDeg(Number(e.target.value))}
                className="mt-2 w-full accent-amber-600"
              />
            </div>
            <div>
              <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-600">
                <span>Top Angle α ({alphaDeg}°)</span>
                {sightActive && liveSightAngle !== null && (
                  <button
                    type="button"
                    onClick={() => setAlphaDeg(Math.round(liveSightAngle))}
                    className="rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] text-white"
                  >
                    Tap Top
                  </button>
                )}
              </div>
              <input
                type="range"
                min={-15}
                max={70}
                value={alphaDeg}
                onChange={(e) => setAlphaDeg(Number(e.target.value))}
                className="mt-2 w-full accent-amber-600"
              />
            </div>
          </div>
        )}

        {obsMethod === "paced_distance" && (
          <div className="mt-3 grid gap-3 rounded-xl bg-[#FAF8F4] p-3 sm:grid-cols-2">
            <div>
              <label className="text-[11px] font-semibold text-zinc-600">
                Walked Steps ({pacedSteps} steps ≈ {pacesToMetres(pacedSteps)}m)
              </label>
              <input
                type="range"
                min={2}
                max={40}
                value={pacedSteps}
                onChange={(e) => setPacedSteps(Number(e.target.value))}
                className="mt-2 w-full accent-amber-600"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-zinc-600">
                Top Angle α ({alphaDeg}°)
              </label>
              <input
                type="range"
                min={-10}
                max={70}
                value={alphaDeg}
                onChange={(e) => setAlphaDeg(Number(e.target.value))}
                className="mt-2 w-full accent-amber-600"
              />
            </div>
          </div>
        )}

        {obsMethod === "manual" && (
          <div className="mt-3 grid gap-3 rounded-xl bg-[#FAF8F4] p-3 sm:grid-cols-2">
            <div>
              <label className="text-[11px] font-semibold text-zinc-600">Distance (m)</label>
              <input
                type="number"
                step="0.5"
                min="0.5"
                value={manualDist}
                onChange={(e) => setManualDist(Number(e.target.value) || 1)}
                className="mt-1 w-full rounded-lg border border-[#E5E1D8] bg-white px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-zinc-600">Height (m)</label>
              <input
                type="number"
                step="0.2"
                min="0.2"
                value={manualHeight}
                onChange={(e) => setManualHeight(Number(e.target.value) || 1)}
                className="mt-1 w-full rounded-lg border border-[#E5E1D8] bg-white px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2">
          <div className="font-mono text-xs text-[#0F1E1A]">
            Estimated: <strong>{previewTrig.heightM}m</strong> tall at{" "}
            <strong>{previewTrig.distanceM}m</strong> away (range {previewTrig.heightRangeM[0]}–
            {previewTrig.heightRangeM[1]}m)
          </div>
          <button
            type="button"
            onClick={addObstacle}
            className="inline-flex items-center gap-1 rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700"
          >
            <Plus className="h-3.5 w-3.5" /> Add Obstacle
          </button>
        </div>

        {/* Existing Obstacles List */}
        {obstacles.length > 0 && (
          <div className="mt-3 space-y-1.5">
            {obstacles.map((o) => (
              <div
                key={o.id}
                className="flex items-center justify-between rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-bold text-[#0F1E1A]">{o.label}</span>{" "}
                  <span className="font-mono text-zinc-600">
                    · {o.heightM}m ({o.heightRangeM[0]}–{o.heightRangeM[1]}m) @ {o.distanceM}m, Az{" "}
                    {o.azimuthDeg}° (width {o.widthDeg}°)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onObstaclesChange(obstacles.filter((x) => x.id !== o.id))}
                  className="rounded-lg p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                  aria-label="Remove obstacle"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* SunCalc Shadow Simulator */}
      <SunPathVisualizer
        location={effectiveLocation}
        panelTiltDeg={panelTiltDeg}
        panelAzimuthDeg={panelAzimuthDeg}
        structureHeightM={structureHeightM}
        obstacles={obstacles}
        lang={lang}
      />

      {/* Welder Tilt & Sun-Shadow Alignment */}
      <WelderHelper
        location={effectiveLocation}
        targetTiltDeg={panelTiltDeg}
        targetAzimuthDeg={panelAzimuthDeg}
        frame={frame}
        onCaptureFrame={onCaptureFrame}
        lang={lang}
      />
    </div>
  );
}
