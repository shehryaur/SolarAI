/**
 * Monthly energy model. Daily-average balance per month:
 *   load L = D (solar hours) + N (night)
 *   PV P → direct self-use (min(P, D) × mismatch) → battery → export (if allowed)
 * Deliberately simple and transparent; every assumption is listed in ASSUMPTIONS.
 */
import type { SolarResource } from "@/contracts";
import { DAYS_IN_MONTH } from "./data";

export const PERFORMANCE_RATIO = 0.78; // inverter, wiring, soiling, PK heat derate
export const DIRECT_MATCH = 0.9; // share of the overlap that actually lines up hour-by-hour
export const ASSUMPTIONS = [
  `Performance ratio ${PERFORMANCE_RATIO} (heat, dust, wiring, inverter losses).`,
  `${Math.round(DIRECT_MATCH * 100)}% of daytime load overlapping PV output is self-consumed hour-by-hour.`,
  "One battery cycle per day; batteries charge only from surplus PV.",
  "On-grid inverters shut down during load-shedding (anti-islanding) and give no backup.",
  "Tariffs flat in real terms over 10 years; panels degrade 0.5%/year.",
];

/** Solar declination (deg) on mid-month day of year. */
function declination(month0: number): number {
  const n = [17, 47, 75, 105, 135, 162, 198, 228, 258, 288, 318, 344][month0];
  return 23.44 * Math.sin(((2 * Math.PI) / 365) * (284 + n));
}

/**
 * Monthly ratio of plane-of-array to horizontal irradiation for an equator-facing tilt.
 * Beam part uses noon incidence; azimuth deviation shrinks the effective tilt; 25% treated as diffuse.
 */
export function tiltFactor(latDeg: number, tiltDeg: number, azimuthDeg: number, month0: number): number {
  const rad = Math.PI / 180;
  const southDev = Math.abs((((azimuthDeg - 180) % 360) + 540) % 360 - 180); // 0 = due south
  const effTilt = tiltDeg * Math.cos(southDev * rad);
  const d = declination(month0);
  const horiz = Math.cos((latDeg - d) * rad);
  const tilted = Math.cos((latDeg - d - effTilt) * rad);
  if (horiz <= 0.05) return 1;
  const r = 0.75 * (tilted / horiz) + 0.25 * ((1 + Math.cos(tiltDeg * rad)) / 2);
  return Math.min(1.5, Math.max(0.6, r));
}

/** kWh per kWp per day, by month, for this site/orientation, including shading losses. */
export function yieldPerKwPerDay(
  solar: SolarResource,
  tiltDeg: number,
  azimuthDeg: number,
  shadingLossPct: number[] = Array(12).fill(0),
): number[] {
  return solar.monthlyPeakSunHours.map((psh, m) => {
    const tf = solar.plane === "tilted" && solar.tiltDeg !== undefined && Math.abs(solar.tiltDeg - tiltDeg) < 1
      ? 1
      : solar.plane === "tilted"
        ? tiltFactor(solar.location.lat, tiltDeg, azimuthDeg, m) / tiltFactor(solar.location.lat, solar.tiltDeg ?? tiltDeg, 180, m)
        : tiltFactor(solar.location.lat, tiltDeg, azimuthDeg, m);
    return psh * PERFORMANCE_RATIO * tf * (1 - (shadingLossPct[m] ?? 0) / 100);
  });
}

export interface BalanceInput {
  monthlyKwh: number[];
  daytimeShare: number;
  pvKw: number;
  yieldPerKwDay: number[];
  batteryUsableKwh: number;
  roundTrip: number;
  exportAllowed: boolean;
}

export interface MonthBalance {
  loadKwh: number;
  pvKwh: number;
  selfKwh: number; // direct + battery discharge
  exportKwh: number;
  importKwh: number;
  curtailedKwh: number;
}

export function energyBalance(i: BalanceInput): MonthBalance[] {
  return DAYS_IN_MONTH.map((days, m) => {
    const L = Math.max(0, i.monthlyKwh[m]) / days;
    const D = L * i.daytimeShare;
    const N = L - D;
    const P = i.pvKw * i.yieldPerKwDay[m];
    const direct = Math.min(P, D) * DIRECT_MATCH;
    const surplus = P - direct;
    const charged = Math.min(surplus, i.roundTrip > 0 ? i.batteryUsableKwh / i.roundTrip : 0);
    const discharge = Math.min(charged * i.roundTrip, N + (D - direct)); // battery also fills daytime mismatch
    const leftover = surplus - charged;
    const exp = i.exportAllowed ? leftover : 0;
    const self = direct + discharge;
    return {
      loadKwh: L * days,
      pvKwh: P * days,
      selfKwh: self * days,
      exportKwh: exp * days,
      importKwh: Math.max(0, L - self) * days,
      curtailedKwh: (leftover - exp) * days,
    };
  });
}

export function sumBalance(b: MonthBalance[]): Omit<MonthBalance, never> {
  return b.reduce(
    (a, m) => ({
      loadKwh: a.loadKwh + m.loadKwh,
      pvKwh: a.pvKwh + m.pvKwh,
      selfKwh: a.selfKwh + m.selfKwh,
      exportKwh: a.exportKwh + m.exportKwh,
      importKwh: a.importKwh + m.importKwh,
      curtailedKwh: a.curtailedKwh + m.curtailedKwh,
    }),
    { loadKwh: 0, pvKwh: 0, selfKwh: 0, exportKwh: 0, importKwh: 0, curtailedKwh: 0 },
  );
}

/** Standard inverter sizes sold in Pakistan. */
const ON_GRID_SIZES = [3, 5, 6, 8, 10, 12, 15, 20, 25, 30];
const HYBRID_SIZES = [3.6, 4, 6, 8, 10, 12, 16];

export function pickInverterKw(type: "on_grid" | "hybrid", pvKw: number, peakDemandKw: number): number {
  const sizes = type === "on_grid" ? ON_GRID_SIZES : HYBRID_SIZES;
  // DC/AC ratio up to 1.3 is normal; hybrid must also carry the backed-up load.
  const need = type === "on_grid" ? pvKw / 1.3 : Math.max(pvKw / 1.3, peakDemandKw);
  return sizes.find((s) => s >= need - 1e-9) ?? sizes[sizes.length - 1];
}

/** Noon-at-10am sun elevation on 21 Dec (deg) — used for row spacing. */
export function winterMorningElevationDeg(latDeg: number): number {
  const rad = Math.PI / 180;
  const d = -23.44 * rad;
  const lat = latDeg * rad;
  const h = 30 * rad; // 10:00 solar time
  return Math.asin(Math.sin(lat) * Math.sin(d) + Math.cos(lat) * Math.cos(d) * Math.cos(h)) / rad;
}
