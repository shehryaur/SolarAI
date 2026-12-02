import * as SunCalc from "suncalc";
import type { ComputeShading, GeoPoint, Obstacle, ShadingResult } from "@/contracts";

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/** Direct beam fraction of plane-of-array irradiance lost when direct sun is occluded. */
const DIRECT_BEAM_LOSS_FACTOR = 0.78;

function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function shortestAngleDiffDeg(a: number, b: number): number {
  const diff = normalizeDeg(a - b);
  return diff > 180 ? diff - 360 : diff;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export interface HourlySunSample {
  /** Local PKT hour (e.g. 6.5 = 06:30 PKT). */
  hourLocal: number;
  sunAzimuthDeg: number;
  sunAltitudeDeg: number;
  shaded: boolean;
  blockedByLabel?: string;
  /** Relative clear-sky POA irradiance weight [0..1]. */
  poaWeight: number;
}

function effectiveObstacleHeight(obs: Obstacle, pessimistic: boolean): number {
  if (pessimistic) {
    return Math.max(obs.heightM, obs.heightRangeM[1]);
  }
  return obs.heightM;
}

function isOccludedByObstacle(
  sunAzimuthDeg: number,
  sunAltitudeDeg: number,
  structureHeightM: number,
  obstacle: Obstacle,
  pessimistic: boolean,
): boolean {
  const deltaAz = Math.abs(shortestAngleDiffDeg(sunAzimuthDeg, obstacle.azimuthDeg));
  if (deltaAz > obstacle.widthDeg / 2) {
    return false;
  }
  const obsTopM = effectiveObstacleHeight(obstacle, pessimistic);
  const netHeightAboveArray = obsTopM - structureHeightM;
  if (netHeightAboveArray <= 0) {
    return false;
  }
  const blockingAngleDeg = Math.atan2(netHeightAboveArray, obstacle.distanceM) * RAD_TO_DEG;
  return sunAltitudeDeg <= blockingAngleDeg;
}

/**
 * Simulates one day (the 21st of `monthIndex` 0..11) in Pakistan Standard Time (UTC+5)
 * at 30-minute resolution. Used both by `computeShading` and the UI shadow visualizer.
 */
export function simulateDaySunPath(input: {
  location: Pick<GeoPoint, "lat" | "lng">;
  panelTiltDeg: number;
  panelAzimuthDeg: number;
  structureHeightM: number;
  obstacles: Obstacle[];
  monthIndex: number; // 0..11
  year?: number;
  pessimistic?: boolean;
}): HourlySunSample[] {
  const year = input.year ?? 2026;
  const pessimistic = input.pessimistic ?? false;
  const tiltRad = input.panelTiltDeg * DEG_TO_RAD;
  const panelAzRad = input.panelAzimuthDeg * DEG_TO_RAD;

  // Use local longitude-derived solar offset when outside Pakistan, defaulting to PKT (+5) inside region.
  const tzOffsetHours =
    input.location.lng >= 60 && input.location.lng <= 78
      ? 5
      : Math.round(input.location.lng / 15);

  const samples: HourlySunSample[] = [];
  for (let halfHour = 10; halfHour <= 40; halfHour++) {
    const hourLocal = halfHour / 2; // 05:00 .. 20:00
    const utcMs =
      Date.UTC(year, input.monthIndex, 21, 0, 0, 0) + (hourLocal - tzOffsetHours) * 3600_000;
    const pos = SunCalc.getPosition(new Date(utcMs), input.location.lat, input.location.lng);
    const sunAltitudeDeg = pos.altitude;
    const sunAzimuthDeg = normalizeDeg(pos.azimuth);

    if (sunAltitudeDeg <= 2) {
      continue;
    }

    const altRad = sunAltitudeDeg * DEG_TO_RAD;
    const azRad = sunAzimuthDeg * DEG_TO_RAD;
    const cosIncidence =
      Math.sin(altRad) * Math.cos(tiltRad) +
      Math.cos(altRad) * Math.sin(tiltRad) * Math.cos(azRad - panelAzRad);

    // Clear-sky weight on tilted surface (diffuse floor ~0.12 when sun is up behind panel)
    const directWeight = Math.max(0, cosIncidence) * Math.pow(Math.sin(altRad), 0.35);
    const poaWeight = Math.max(0.05, directWeight);

    let blockedByLabel: string | undefined;
    for (const obs of input.obstacles) {
      if (
        isOccludedByObstacle(
          sunAzimuthDeg,
          sunAltitudeDeg,
          input.structureHeightM,
          obs,
          pessimistic,
        )
      ) {
        blockedByLabel = obs.label;
        break;
      }
    }

    samples.push({
      hourLocal,
      sunAzimuthDeg: round1(sunAzimuthDeg),
      sunAltitudeDeg: round1(sunAltitudeDeg),
      shaded: blockedByLabel !== undefined,
      blockedByLabel,
      poaWeight: Math.round(poaWeight * 1000) / 1000,
    });
  }

  return samples;
}

function runAnnualShadingPass(
  input: Parameters<ComputeShading>[0],
  pessimistic: boolean,
): {
  monthlyLossPct: number[];
  annualLossPct: number;
  worstMonths: number[];
  worstDayShadedHours: number[];
} {
  if (input.obstacles.length === 0) {
    return {
      monthlyLossPct: new Array<number>(12).fill(0),
      annualLossPct: 0,
      worstMonths: [],
      worstDayShadedHours: [],
    };
  }

  const year = input.year ?? 2026;
  const monthlyLossPct: number[] = [];
  let totalWeight = 0;
  let totalLostWeight = 0;

  let worstMonthIdx = 0;
  let maxMonthLoss = -1;
  let worstSamples: HourlySunSample[] = [];

  for (let m = 0; m < 12; m++) {
    const samples = simulateDaySunPath({
      location: input.location,
      panelTiltDeg: input.panelTiltDeg,
      panelAzimuthDeg: input.panelAzimuthDeg,
      structureHeightM: input.structureHeightM,
      obstacles: input.obstacles,
      monthIndex: m,
      year,
      pessimistic,
    });

    let monthWeight = 0;
    let monthLost = 0;
    for (const s of samples) {
      monthWeight += s.poaWeight;
      if (s.shaded) {
        monthLost += s.poaWeight * DIRECT_BEAM_LOSS_FACTOR;
      }
    }

    const lossPct = monthWeight > 0 ? Math.min(100, (monthLost / monthWeight) * 100) : 0;
    const rounded = round1(lossPct);
    monthlyLossPct.push(rounded);

    totalWeight += monthWeight;
    totalLostWeight += monthLost;

    if (rounded > maxMonthLoss) {
      maxMonthLoss = rounded;
      worstMonthIdx = m;
      worstSamples = samples;
    }
  }

  const annualLossPct =
    totalWeight > 0 ? round1(Math.min(100, (totalLostWeight / totalWeight) * 100)) : 0;

  const worstMonths =
    maxMonthLoss <= 0
      ? []
      : monthlyLossPct
          .map((loss, idx) => ({ month: idx + 1, loss }))
          .filter((x) => x.loss > 0 && x.loss >= maxMonthLoss * 0.7)
          .sort((a, b) => b.loss - a.loss)
          .slice(0, 4)
          .map((x) => x.month);

  if (worstMonths.length === 0 && maxMonthLoss > 0) {
    worstMonths.push(worstMonthIdx + 1);
  }

  const worstDayShadedHours = worstSamples.filter((s) => s.shaded).map((s) => s.hourLocal);

  return {
    monthlyLossPct,
    annualLossPct,
    worstMonths,
    worstDayShadedHours,
  };
}

/**
 * Pure SunCalc-based monthly and annual obstacle shading model.
 * Accounts for elevated L2/girder `structureHeightM` lifting panels clear of low walls.
 */
export const computeShading: ComputeShading = (input): ShadingResult => {
  const nominal = runAnnualShadingPass(input, input.pessimistic ?? false);
  const pessimisticPass = runAnnualShadingPass(input, true);

  return {
    monthlyLossPct: nominal.monthlyLossPct,
    annualLossPct: nominal.annualLossPct,
    annualLossPctHigh: Math.max(nominal.annualLossPct, pessimisticPass.annualLossPct),
    worstMonths: nominal.worstMonths,
    worstDayShadedHours: nominal.worstDayShadedHours,
    obstacles: input.obstacles,
  };
};
