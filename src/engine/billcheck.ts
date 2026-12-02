import type { Bill, BillCheck } from "@/contracts";
import { monthlyBill } from "./tariff";

/**
 * Cross-check an extracted bill. The printed amount also contains FPA, arrears, TV fee and
 * other items we don't model, so tolerance is wide: ≤20% ok, ≤40% low confidence, else mismatch.
 */
export function checkBill(bill: Bill): BillCheck {
  const issues: string[] = [];
  if (bill.sanctionedLoadKw <= 0 || bill.sanctionedLoadKw > 50) issues.push(`sanctioned load ${bill.sanctionedLoadKw} kW looks wrong`);
  if (bill.peakUnits !== undefined && bill.offPeakUnits !== undefined) {
    const sum = bill.peakUnits + bill.offPeakUnits;
    if (Math.abs(sum - bill.currentUnits) > 2) issues.push(`peak + off-peak (${sum}) ≠ units (${bill.currentUnits})`);
  }
  const hist = bill.history.map((h) => h.units).filter((u) => u > 0);
  if (hist.length >= 3) {
    const max = Math.max(...hist);
    if (bill.currentUnits > max * 3) issues.push(`current units ${bill.currentUnits} far above 12-month max ${max}`);
  }
  if (bill.tariffCategory === "residential_protected" && hist.some((u) => u > 200)) issues.push("protected tariff but history has months over 200 units");

  if (bill.amountPayablePkr === undefined || bill.currentUnits <= 0) {
    return { status: issues.length ? "low_confidence" : "not_checkable", issues };
  }
  const re = monthlyBill(bill.currentUnits, bill.tariffCategory, {
    peakShare: bill.peakUnits !== undefined && bill.currentUnits > 0 ? bill.peakUnits / bill.currentUnits : undefined,
  }).totalPkr;
  const delta = ((bill.amountPayablePkr - re) / re) * 100;
  const abs = Math.abs(delta);
  let status: BillCheck["status"] = abs <= 20 ? "ok" : abs <= 40 ? "low_confidence" : "mismatch";
  if (status === "ok" && issues.length) status = "low_confidence";
  if (abs > 20) issues.push(`printed Rs ${Math.round(bill.amountPayablePkr)} vs recomputed Rs ${Math.round(re)} (${delta.toFixed(0)}%) — check units/tariff or arrears`);
  return {
    status,
    printedAmountPkr: bill.amountPayablePkr,
    recomputedAmountPkr: Math.round(re),
    deltaPct: Math.round(delta * 10) / 10,
    issues,
  };
}
