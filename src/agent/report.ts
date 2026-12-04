import type { AuditReport, Msg } from "@/contracts";
import { fmt, KIND_LABEL, KIND_SHORT } from "@/engine/scenarios";
import { summarizeBill } from "@/engine/billsummary";
import { SUMMARY_MAX_EN, SUMMARY_MAX_UR } from "@/engine/verify";
import { completeSite } from "./facts";
import type { AuditState } from "./state";

/** Assemble the report body from state. Returns an error string if a required piece is missing. */
export function assembleReport(s: AuditState, summary: Msg): Omit<AuditReport, "verifier"> | string {
  if (!s.load) return "load profile missing — call analyze_load";
  if (!s.solar) return "solar resource missing — call get_solar_resource";
  if (!s.scenarios || !s.recommendation) return "scenarios missing — call run_scenarios";
  if (s.dirty) return "facts changed since the last run_scenarios — call run_scenarios again";
  if (s.quote && !s.quoteAudit) return "quote was read but not audited — call audit_quote";
  let site;
  try {
    site = completeSite(s);
  } catch {
    return "site location missing";
  }
  return {
    id: s.id,
    createdAt: s.createdAt,
    language: s.language,
    provider: s.provider,
    bill: s.bill,
    billCheck: s.billCheck,
    billSummary: s.bill ? summarizeBill(s.bill, { hasSolar: (s.design?.pvKw ?? 0) > 0, monthIndex: Number(s.createdAt.slice(5, 7)) - 1 }) : undefined,
    load: s.load,
    swaps: s.swaps ?? [],
    site,
    solar: s.solar,
    shading: s.shading,
    roofScan: s.roofScan,
    rules: s.rules ?? [],
    scenarios: s.scenarios,
    recommendation: s.recommendation,
    design: s.design,
    quote: s.quote,
    quoteAudit: s.quoteAudit,
    jobSheet: s.jobSheet,
    budgetPkr: s.site.budgetPkr,
    market: s.market.length ? s.market.map((m) => ({ ...m, listings: m.listings.slice(0, 6) })) : undefined,
    summary,
  };
}

/**
 * Deterministic one-sentence summary (≤120 chars en / ≤160 ur) built only from computed values.
 * Used offline and whenever the LLM's summary is rejected. Details (rules, quote, shade) have
 * their own sections on the results screen, so this stays a headline.
 */
export function templateSummary(s: AuditState): Msg {
  const rec = s.recommendation;
  if (!rec) return { en: "No recommendation yet.", ur: "ابھی کوئی تجویز نہیں۔" };
  const best = s.scenarios?.find((x) => x.kind === rec.best);
  const short = KIND_SHORT[rec.best];
  const b = rec.budget;
  const pick = (options: string[], max: number) => options.find((o) => o.length <= max) ?? options[options.length - 1];

  if (rec.best === "status_quo" || !best) {
    return { en: "Your current setup is the best value for now.", ur: "فی الحال موجودہ نظام ہی بہتر ہے۔" };
  }
  if (b?.phased && !["on_grid_net_billing", "hybrid_tubular", "hybrid_lithium"].includes(rec.best)) {
    const later = KIND_SHORT[b.unconstrainedBest];
    return {
      en: pick([`${short.en} now (Rs ${fmt(best.capexPkr)}); ${later.en.toLowerCase()} later (Rs ${fmt(b.unconstrainedCapexPkr)}).`, `${short.en} now; solar later.`], SUMMARY_MAX_EN),
      ur: pick([`ابھی ${short.ur} (${fmt(best.capexPkr)} روپے)، سولر بعد میں (${fmt(b.unconstrainedCapexPkr)} روپے)۔`, `ابھی ${short.ur}، سولر بعد میں۔`], SUMMARY_MAX_UR),
    };
  }
  const pb = best.paybackYears !== null ? `, ${best.paybackYears.toFixed(1)}-yr payback` : "";
  const pbUr = best.paybackYears !== null ? `، ${best.paybackYears.toFixed(1)} سال میں واپسی` : "";
  return {
    en: pick(
      [
        `${short.en}: Rs ${fmt(best.capexPkr)}, saves Rs ${fmt(best.annualNetSavingsPkr)}/yr${pb}.`,
        `${short.en}: Rs ${fmt(best.capexPkr)}${pb}.`,
        `${short.en} is your best option.`,
      ],
      SUMMARY_MAX_EN,
    ),
    ur: pick(
      [`${short.ur}: ${fmt(best.capexPkr)} روپے، سالانہ بچت ${fmt(best.annualNetSavingsPkr)} روپے${pbUr}۔`, `${short.ur} آپ کے لیے بہترین ہے۔`],
      SUMMARY_MAX_UR,
    ),
  };
}

export function bestLabel(s: AuditState): string {
  return s.recommendation ? KIND_LABEL[s.recommendation.best].en : "";
}
