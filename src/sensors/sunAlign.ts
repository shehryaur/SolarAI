import * as SunCalc from "suncalc";
import type { GeoPoint, Msg } from "@/contracts";

export interface SunAlignmentGuide {
  sunAzimuthDeg: number;
  sunAltitudeDeg: number;
  /** Direction a vertical stick/pole's shadow points (true north = 0°, east = 90°, south = 180°). */
  shadowAzimuthDeg: number;
  /** True when the sun is high enough (>5°) to cast a crisp shadow. */
  usableShadow: boolean;
  /** Relative clockwise angle from current shadow line to true due-south (180°). */
  offsetFromShadowToSouthDeg: number;
  recommendedTiltDeg: number;
  recommendedAzimuthDeg: number;
}

export function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function shortestSignedAngleDiff(fromDeg: number, toDeg: number): number {
  const diff = normalizeDeg(toDeg - fromDeg);
  return diff > 180 ? diff - 360 : diff;
}

/**
 * SunCalc v2 returns azimuth and altitude in degrees (azimuth clockwise from True North).
 * Pure with explicit `date` argument so it stays deterministic in tests.
 */
export function getSunPositionDeg(
  location: Pick<GeoPoint, "lat" | "lng">,
  date: Date,
): { azimuthDeg: number; altitudeDeg: number } {
  const pos = SunCalc.getPosition(date, location.lat, location.lng);
  return {
    azimuthDeg: Math.round(normalizeDeg(pos.azimuth) * 10) / 10,
    altitudeDeg: Math.round(pos.altitude * 10) / 10,
  };
}

/**
 * Computes annual-optimal fixed tilt for Pakistan latitudes (~24°N Karachi to ~34°N Islamabad/Peshawar),
 * slightly conservative for summer peak & elevated L2 wind resistance.
 */
export function recommendedPanelTiltDeg(lat: number): number {
  const absLat = Math.abs(lat);
  // Empirical annual-yield rule of thumb in northern South Asia: ~0.76 * lat, clamped 15..32°
  return Math.round(Math.min(32, Math.max(15, absLat * 0.76)));
}

/**
 * Steel GI/iron solar frames distort magnetic compasses by 10–40°.
 * Using a vertical stick/plumb shadow + SunCalc sun azimuth gives true-north azimuth with 0 magnetic error.
 */
export function getSunAlignmentGuide(location: Pick<GeoPoint, "lat" | "lng">, date: Date): SunAlignmentGuide {
  const sun = getSunPositionDeg(location, date);
  const shadowAzimuthDeg = Math.round(normalizeDeg(sun.azimuthDeg + 180) * 10) / 10;
  const recommendedAzimuthDeg = location.lat >= 0 ? 180 : 0;
  const offsetFromShadowToSouthDeg =
    Math.round(shortestSignedAngleDiff(shadowAzimuthDeg, recommendedAzimuthDeg) * 10) / 10;

  return {
    sunAzimuthDeg: sun.azimuthDeg,
    sunAltitudeDeg: sun.altitudeDeg,
    shadowAzimuthDeg,
    usableShadow: sun.altitudeDeg >= 5,
    offsetFromShadowToSouthDeg,
    recommendedTiltDeg: recommendedPanelTiltDeg(location.lat),
    recommendedAzimuthDeg,
  };
}

/**
 * Given the phone's measured angle relative to the sun's shadow line (0° = pointing along shadow),
 * returns the frame's true azimuth clockwise from North.
 */
export function azimuthFromShadowOffset(shadowAzimuthDeg: number, frameOffsetFromShadowDeg: number): number {
  return Math.round(normalizeDeg(shadowAzimuthDeg + frameOffsetFromShadowDeg) * 10) / 10;
}

export function getSteelFrameCompassWarning(): Msg {
  return {
    en: "Steel solar frames distort phone compasses by 10–40°. Step 2m back from metal or use the Sun-Shadow guide below for true South.",
    ur: "لوہے کے سولر فریم کے قریب موبائل کا کمپاس 10 سے 40 ڈگری تک غلطی کر سکتا ہے۔ لوہے سے 2 میٹر دور کھڑے ہوں یا نیچے سورج کے سائے والا طریقہ استعمال کریں۔",
  };
}
