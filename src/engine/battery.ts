import type { BatteryChemistry } from "@/contracts";

export interface ChemistrySpec {
  usableFraction: number; // usable / nominal
  roundTrip: number;
  lifeYears: number; // replacement interval under daily cycling
  moduleKwh: number; // purchase granularity
}

export const CHEMISTRY: Record<Exclude<BatteryChemistry, "none">, ChemistrySpec> = {
  // 12V 200Ah tubular ≈ 2.4 kWh; ~50% DoD for life; ~3–4 years daily cycling in PK heat.
  tubular: { usableFraction: 0.5, roundTrip: 0.8, lifeYears: 4, moduleKwh: 2.4 },
  // 51.2V 100Ah LiFePO4 = 5.12 kWh; ~90% usable; 6000 cycles ≈ 10+ years.
  lithium: { usableFraction: 0.9, roundTrip: 0.92, lifeYears: 10, moduleKwh: 5.12 },
};

/** Smallest bank (in whole modules, min 1; tubular in pairs for 24V+) whose usable energy covers `targetUsableKwh`. */
export function sizeBattery(chem: Exclude<BatteryChemistry, "none">, targetUsableKwh: number): { nominalKwh: number; usableKwh: number; modules: number } {
  const spec = CHEMISTRY[chem];
  let modules = Math.max(1, Math.ceil(targetUsableKwh / (spec.moduleKwh * spec.usableFraction)));
  if (chem === "tubular" && modules % 2 === 1) modules += 1;
  const nominalKwh = round2(modules * spec.moduleKwh);
  return { nominalKwh, usableKwh: round2(nominalKwh * spec.usableFraction), modules };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
