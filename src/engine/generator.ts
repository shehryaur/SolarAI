import type { Generator } from "@/contracts";

/** Annual fuel + maintenance for running the generator through `hoursPerDay` of outage. */
export function generatorAnnualCostPkr(gen: Generator, hoursPerDay: number): { fuelPkr: number; maintenancePkr: number; totalPkr: number } {
  const fuel = Math.max(0, hoursPerDay) * 365 * gen.litresPerHour * gen.fuelPricePkrPerLitre;
  const maint = hoursPerDay > 0 ? gen.maintenancePkrPerYear : 0;
  return { fuelPkr: fuel, maintenancePkr: maint, totalPkr: fuel + maint };
}

/** Cost per backup hour — the number people actually compare against batteries. */
export function generatorCostPerHourPkr(gen: Generator): number {
  return gen.litresPerHour * gen.fuelPricePkrPerLitre;
}
