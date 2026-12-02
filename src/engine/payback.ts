export const HORIZON_YEARS = 10;
export const PANEL_DEGRADATION = 0.005;

export interface CashflowInput {
  capexPkr: number;
  /** Year-1 net savings vs status quo (PKR). */
  annualNetSavingsPkr: number;
  /** Share of savings that comes from PV output (degrades yearly). 0 for non-solar. */
  pvShare: number;
  /** Replacement cost and interval (e.g. tubular batteries every 4 years). */
  replacement?: { costPkr: number; everyYears: number };
}

export interface Cashflow {
  paybackYears: number | null;
  paybackDays: number | null;
  tenYearNetPkr: number;
  yearly: number[]; // net cash per year 1..25 (savings − replacements)
}

export function cashflow(i: CashflowInput): Cashflow {
  const years = 25;
  const yearly: number[] = [];
  for (let y = 1; y <= years; y++) {
    const deg = Math.pow(1 - PANEL_DEGRADATION, y - 1);
    const savings = i.annualNetSavingsPkr * (i.pvShare * deg + (1 - i.pvShare));
    const repl = i.replacement && i.replacement.everyYears > 0 && y % i.replacement.everyYears === 0 && y < years ? i.replacement.costPkr : 0;
    yearly.push(savings - repl);
  }
  let cum = -i.capexPkr;
  let payback: number | null = i.capexPkr <= 0 ? 0 : null;
  for (let y = 0; y < years && payback === null; y++) {
    const next = cum + yearly[y];
    if (next >= 0 && yearly[y] > 0) payback = y + (-cum / yearly[y]);
    cum = next;
  }
  const tenYearNet = yearly.slice(0, HORIZON_YEARS).reduce((s, v) => s + v, 0) - i.capexPkr;
  return {
    paybackYears: payback === null ? null : Math.round(payback * 100) / 100,
    paybackDays: payback === null ? null : Math.round(payback * 365),
    tenYearNetPkr: Math.round(tenYearNet),
    yearly,
  };
}
