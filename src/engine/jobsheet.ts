import type { JobSheet, Obstacle, SystemDesign } from "@/contracts";
import { winterMorningElevationDeg } from "./sizing";

const PANEL_LENGTH_M = 2.38;
const PANEL_ISC_A = 14; // typical 600W+ N-type module
const STD_BREAKERS = [16, 20, 25, 32, 40, 50, 63, 80, 100, 125];
const AC_CABLE: [maxA: number, mm2: number][] = [
  [16, 2.5],
  [25, 4],
  [32, 6],
  [45, 10],
  [60, 16],
  [80, 25],
  [110, 35],
];

export function acCurrentA(inverterKw: number, threePhase: boolean): number {
  return threePhase ? (inverterKw * 1000) / (Math.sqrt(3) * 400) : (inverterKw * 1000) / 230;
}

export function nextBreaker(a: number): number {
  return STD_BREAKERS.find((b) => b >= a) ?? STD_BREAKERS[STD_BREAKERS.length - 1];
}

export function acCableMm2(breakerA: number): number {
  return (AC_CABLE.find(([max]) => max >= breakerA) ?? AC_CABLE[AC_CABLE.length - 1])[1];
}

/** Row spacing so the front row does not shade the back row at 10:00 on 21 Dec. */
export function rowSpacingM(latDeg: number, tiltDeg: number): number {
  const rise = PANEL_LENGTH_M * Math.sin((tiltDeg * Math.PI) / 180);
  const el = Math.max(5, winterMorningElevationDeg(latDeg));
  return Math.round((rise / Math.tan((el * Math.PI) / 180)) * 10) / 10;
}

/** Frame height so the panels' lower edge clears nearby parapets/walls (within 4 m). */
export function minFrameHeightM(obstacles: Obstacle[]): number {
  const near = obstacles.filter((o) => o.distanceM <= 4);
  const h = near.reduce((m, o) => Math.max(m, o.heightRangeM[1] - 0.2 * o.distanceM), 0.3);
  return Math.round(Math.min(h, 3) * 10) / 10;
}

export function buildJobSheet(input: {
  design: SystemDesign;
  latDeg: number;
  threePhase: boolean;
  obstacles: Obstacle[];
}): JobSheet {
  const d = input.design;
  const acA = acCurrentA(d.inverterKw, input.threePhase);
  const acBreaker = nextBreaker(acA * 1.25);
  const dcBreaker = nextBreaker(PANEL_ISC_A * 1.25);
  const rows = rowSpacingM(input.latDeg, d.tiltDeg);
  const frame = minFrameHeightM(input.obstacles);
  const battery =
    d.batteryChemistry === "none"
      ? undefined
      : `${d.batteryChemistry === "lithium" ? "LiFePO4" : "Tubular lead-acid"} ${d.batteryKwhNominal} kWh (${d.batteryKwhUsable} kWh usable)`;
  return {
    panelCount: d.panelCount,
    panelWatt: d.panelWatt,
    tiltDeg: d.tiltDeg,
    azimuthDeg: d.azimuthDeg,
    minFrameHeightM: frame,
    rowSpacingM: rows,
    inverter: `${d.inverterKw} kW ${d.inverterType === "on_grid" ? "on-grid" : "hybrid"}${input.threePhase ? " (3-phase)" : " (single-phase)"}`,
    battery,
    dcCableMm2: 6,
    acCableMm2: acCableMm2(acBreaker),
    dcBreakerA: dcBreaker,
    acBreakerA: acBreaker,
    spdRequired: true,
    earthing: {
      en: "Separate copper earth rod for the panel frames and the DC SPD; target below 5 ohm. Do not share with the house neutral.",
      ur: "پینل فریم اور ڈی سی ایس پی ڈی کے لیے الگ تانبے کی ارتھ راڈ لگائیں؛ 5 اوہم سے کم۔ گھر کے نیوٹرل سے نہ جوڑیں۔",
    },
    steps: [
      { en: `Face the frame true south (${d.azimuthDeg}°). Use the sun-shadow tool, not a compass — steel bends compass readings.`, ur: `فریم کا رخ اصل جنوب (${d.azimuthDeg}°) کی طرف رکھیں۔ قطب نما کے بجائے سورج کے سائے والا طریقہ استعمال کریں — لوہا قطب نما کو غلط کر دیتا ہے۔` },
      { en: `Set panel tilt to ${d.tiltDeg}° — check with the phone tilt meter on the rail.`, ur: `پینل کا جھکاؤ ${d.tiltDeg}° رکھیں — ریل پر فون رکھ کر ٹِلٹ میٹر سے چیک کریں۔` },
      { en: `Lowest panel edge at least ${frame} m above the roof to clear the parapet/tank shadow.`, ur: `پینل کا نچلا کنارہ چھت سے کم از کم ${frame} میٹر اوپر ہو تاکہ دیوار/ٹینکی کا سایہ نہ پڑے۔` },
      { en: `Leave ${rows} m between rows (winter morning shadow).`, ur: `قطاروں کے درمیان ${rows} میٹر فاصلہ رکھیں۔` },
      { en: `DC: 6 mm² solar cable, ${dcBreaker} A DC breaker per string, DC SPD before the inverter.`, ur: `ڈی سی: 6 ملی میٹر سولر تار، ہر سٹرنگ پر ${dcBreaker} ایمپیئر ڈی سی بریکر، انورٹر سے پہلے ڈی سی ایس پی ڈی۔` },
      { en: `AC: ${acCableMm2(acBreaker)} mm² cable and ${acBreaker} A breaker between inverter and DB.`, ur: `اے سی: انورٹر سے ڈی بی تک ${acCableMm2(acBreaker)} ملی میٹر تار اور ${acBreaker} ایمپیئر بریکر۔` },
    ],
  };
}
