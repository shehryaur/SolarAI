/**
 * Deterministic verifier. Runs on every report before it is shown or saved.
 * - checks physical/financial invariants of each scenario
 * - checks NEPRA 2026 rules against the recommended design
 * - checks that every number in the LLM-written summary exists in the structured data
 * Errors send the agent back to fix things; warnings are shown to the user.
 */
import type { AuditReport, VerifierIssue } from "@/contracts";
import { TARIFFS } from "./data";
import { netBillingCapKw } from "./nepra2026";

const EPS = 1; // kWh / PKR rounding slack
export const SUMMARY_MAX_EN = 120;
export const SUMMARY_MAX_UR = 160;

export function verifyReport(r: Omit<AuditReport, "verifier">): VerifierIssue[] {
  const issues: VerifierIssue[] = [];
  const err = (code: string, message: string, path?: string) => issues.push({ code, severity: "error", message, path });
  const warn = (code: string, message: string, path?: string) => issues.push({ code, severity: "warn", message, path });

  // ── scenarios ──
  r.scenarios.forEach((s, i) => {
    const p = `scenarios[${i}]`;
    const e = s.energy;
    if (!s.feasible) return;
    if (e.selfConsumedKwh + e.exportedKwh > e.pvGenerationKwh + EPS * 2) err("ENERGY_BALANCE", `${s.kind}: self-use + export exceeds generation`, p);
    if (e.selfConsumptionRatio < 0 || e.selfConsumptionRatio > 1) err("RATIO_RANGE", `${s.kind}: self-consumption ratio out of range`, p);
    if (e.gridImportKwh < 0) err("NEGATIVE_IMPORT", `${s.kind}: negative grid import`, p);
    if (s.annualGridBillAfterPkr > s.annualGridBillBeforePkr + EPS && s.kind !== "generator_only") err("BILL_INCREASED", `${s.kind}: bill after > before`, p);
    if (s.paybackYears !== null && s.annualNetSavingsPkr > 0 && s.capexPkr > 0) {
      const naive = s.capexPkr / s.annualNetSavingsPkr;
      if (Math.abs(naive - s.paybackYears) / naive > 0.35) err("PAYBACK_INCONSISTENT", `${s.kind}: payback ${s.paybackYears}y vs capex/savings ${naive.toFixed(2)}y`, p);
    }
    if (s.paybackYears !== null && s.paybackDays !== null && Math.abs(s.paybackYears * 365 - s.paybackDays) > 2) err("PAYBACK_DAYS", `${s.kind}: payback days ≠ years × 365`, p);
    if (s.design && s.design.panelCount * s.design.panelWatt > 0 && Math.abs((s.design.panelCount * s.design.panelWatt) / 1000 - s.design.pvKw) > 0.02)
      err("DESIGN_KW", `${s.kind}: panelCount × panelWatt ≠ pvKw`, p);
  });

  // ── recommendation ──
  const best = r.scenarios.find((s) => s.kind === r.recommendation.best);
  if (!best) err("RECOMMENDATION_MISSING", `recommended scenario ${r.recommendation.best} not in scenarios`, "recommendation");
  else if (!best.feasible) err("RECOMMENDATION_INFEASIBLE", `recommended scenario ${best.kind} is not feasible`, "recommendation");

  // ── NEPRA 2026 against recommended design ──
  const bill = r.bill;
  const design = best?.design;
  if (bill && design && best && (best.energy.exportedKwh > 0 || best.kind === "on_grid_net_billing")) {
    if (TARIFFS.netBilling.requiresThreePhase && bill.phase === "single")
      err("RULE_THREE_PHASE", "recommended design exports to the grid on a single-phase connection", "recommendation");
    const cap = netBillingCapKw(bill.sanctionedLoadKw);
    if (design.pvKw > cap + 1e-6) err("RULE_SANCTIONED_CAP", `recommended ${design.pvKw} kW exceeds 1× sanctioned load ${cap} kW`, "design");
  }
  if (r.design && best?.design && r.design.pvKw !== best.design.pvKw) err("DESIGN_MISMATCH", "report.design differs from recommended scenario design", "design");

  // ── job sheet matches design ──
  if (r.jobSheet && r.design) {
    if (r.jobSheet.panelCount !== r.design.panelCount) err("JOBSHEET_PANELS", "job sheet panel count ≠ design", "jobSheet");
    if (r.jobSheet.tiltDeg !== r.design.tiltDeg) err("JOBSHEET_TILT", "job sheet tilt ≠ design", "jobSheet");
  }

  // ── inputs sanity ──
  const psh = r.solar.annualAvgPeakSunHours;
  if (psh < 1.5 || psh > 9) err("SOLAR_IMPLAUSIBLE", `average peak sun hours ${psh} outside 1.5–9`, "solar");
  if (r.solar.source === "fallback_table") warn("SOLAR_FALLBACK", "Solar data came from the offline table, not NASA POWER / Open-Meteo.", "solar");
  r.shading?.obstacles.forEach((o, i) => {
    if (o.heightM < o.heightRangeM[0] - 1e-6 || o.heightM > o.heightRangeM[1] + 1e-6) err("HEIGHT_RANGE", `obstacle ${o.label}: height outside its own range`, `shading.obstacles[${i}]`);
  });
  if (r.billCheck && (r.billCheck.status === "mismatch" || r.billCheck.status === "low_confidence"))
    warn("BILL_CHECK", `Bill check: ${r.billCheck.status} — ${r.billCheck.issues.join("; ")}`, "billCheck");
  if (TARIFFS.residential.status !== "verified") warn("TARIFF_UNVERIFIED", "Residential slab rates are placeholders pending manual verification.", "rules");
  if (r.quoteAudit?.matchesDesign === false) warn("QUOTE_DESIGN_MISMATCH", "The installer quote does not match the recommended design.", "quoteAudit");

  // ── short summary: one sentence the results screen can show as-is ──
  const LIMIT = { en: SUMMARY_MAX_EN, ur: SUMMARY_MAX_UR } as const;
  for (const lang of ["en", "ur"] as const) {
    const text = r.summary[lang]?.trim();
    if (!text) continue;
    if (text.length > LIMIT[lang]) err("SUMMARY_TOO_LONG", `summary.${lang} is ${text.length} chars; max ${LIMIT[lang]} (one short sentence)`, `summary.${lang}`);
  }

  // ── grounded summary ──
  const grounded = groundedNumbers(r);
  for (const lang of ["en", "ur"] as const) {
    const text = r.summary[lang];
    if (!text) continue;
    for (const n of extractNumbers(text)) {
      if (!isGrounded(n, grounded)) err("UNGROUNDED_NUMBER", `summary.${lang} mentions ${n}, which is not in the computed results`, `summary.${lang}`);
    }
  }
  return issues;
}

export function hasErrors(issues: VerifierIssue[]): boolean {
  return issues.some((i) => i.severity === "error");
}

// ───────── number grounding ─────────

const URDU_DIGITS: Record<string, string> = {
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "٫": ".", "٬": ",",
};

export function extractNumbers(text: string): number[] {
  const t = text.replace(/[۰-۹٠-٩٫٬]/g, (c) => URDU_DIGITS[c] ?? c);
  const out: number[] = [];
  for (const m of t.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const raw = m[0].replace(/,(?=\d{2,3}\b)/g, "").replace(/,/g, "");
    const n = Number(raw);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

/** Small integers (counts, months, "10 years", "1×") and calendar years are always allowed. */
function isTrivial(n: number): boolean {
  return (Number.isInteger(n) && n <= 12) || (Number.isInteger(n) && n >= 2020 && n <= 2040) || n === 25 || n === 100;
}

export function groundedNumbers(r: object): number[] {
  const out: number[] = [];
  const walk = (v: unknown, key: string) => {
    if (key === "summary") return;
    if (typeof v === "number" && Number.isFinite(v)) {
      out.push(v);
      if (Math.abs(v) >= 1000) out.push(v / 1000, v / 100_000, v / 1_000_000); // "Rs 6.1 lakh", "4.4k"
      if (Math.abs(v) <= 1) out.push(v * 100); // ratios quoted as %
      if (/Pkr$/.test(key) && Math.abs(v) >= 1000) out.push(v / 12); // "per month"
      if (/Kwh$/.test(key) && Math.abs(v) >= 365) out.push(v / 12, v / 365); // monthly / daily energy
    } else if (typeof v === "string") {
      for (const n of extractNumbers(v)) out.push(n);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(r, "");
  // Constants the summary may legitimately quote.
  out.push(TARIFFS.netBilling.naeppPkrPerKwh, TARIFFS.netBilling.napppLegacyPkrPerKwh, TARIFFS.netBilling.directDiscoApprovalMaxKw);
  return out;
}

export function isGrounded(n: number, pool: number[]): boolean {
  if (isTrivial(n)) return true;
  return pool.some((p) => {
    const a = Math.abs(p);
    if (a === 0) return n === 0;
    // Accept rounding to the precision the writer used.
    const decimals = (String(n).split(".")[1] ?? "").length;
    const step = Math.pow(10, -decimals);
    if (Math.abs(n - a) <= step / 2 + 1e-9) return true;
    // Accept "about" rounding of large numbers (Rs 1,240,000 → 1,200,000): within 2.5%.
    // Only for visibly rounded numbers (trailing zeros), e.g. 612,000 for 611,715.
    return n >= 1000 && /000$/.test(String(Math.round(n))) && Math.abs(n - a) / a <= 0.01;
  });
}
