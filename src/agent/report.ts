import type { AuditReport, Msg } from "@/contracts";
import { fmt, KIND_LABEL } from "@/engine/scenarios";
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
    load: s.load,
    swaps: s.swaps ?? [],
    site,
    solar: s.solar,
    shading: s.shading,
    rules: s.rules ?? [],
    scenarios: s.scenarios,
    recommendation: s.recommendation,
    design: s.design,
    quote: s.quote,
    quoteAudit: s.quoteAudit,
    jobSheet: s.jobSheet,
    summary,
  };
}

/** Deterministic summary built only from computed values (used offline and as the fallback). */
export function templateSummary(s: AuditState): Msg {
  const en: string[] = [];
  const ur: string[] = [];
  const rec = s.recommendation;
  if (rec) {
    en.push(rec.rationale.en);
    if (rec.rationale.ur) ur.push(rec.rationale.ur);
  }
  const blocks = (s.rules ?? []).filter((r) => r.severity === "block");
  const og = s.scenarios?.find((x) => x.kind === "on_grid_net_billing");
  if (og && !og.feasible && s.bill?.phase === "single") {
    en.push("On-grid net billing is not possible on this single-phase connection without a 3-phase conversion.");
    ur.push("اس سنگل فیز کنکشن پر تھری فیز تبدیلی کے بغیر آن گرڈ نیٹ بلنگ ممکن نہیں۔");
  }
  for (const b of blocks) {
    en.push(b.message.en);
    if (b.message.ur) ur.push(b.message.ur);
  }
  const inst = s.installerSizeComparison;
  if (inst && s.design && og?.feasible && inst.pvKw > s.design.pvKw + 0.5) {
    en.push(`A ${inst.pvKw} kW system (the most your connection allows) would earn Rs ${fmt(inst.tenYearNetPkr)} over 10 years vs Rs ${fmt(og.tenYearNetPkr)} for the recommended size.`);
  }
  if (s.quoteAudit) {
    const crit = s.quoteAudit.findings.filter((f) => f.severity === "critical");
    if (crit.length) {
      en.push(`Installer quote: ${crit.length} critical issue(s) — ${crit.map((c) => c.message.en).join(" ")}`);
      ur.push(`انسٹالر کوٹیشن میں ${crit.length} سنگین خامیاں ہیں۔`);
    }
  }
  if (s.shading && s.shading.annualLossPct >= 3) {
    en.push(`Shading costs about ${s.shading.annualLossPct.toFixed(1)}% of yearly output; raise the frame as shown on the job sheet.`);
    ur.push(`سائے کی وجہ سے سالانہ پیداوار تقریباً ${s.shading.annualLossPct.toFixed(1)}٪ کم ہوتی ہے۔`);
  }
  if (!rec) en.push(`No recommendation yet.`);
  return { en: en.join(" "), ur: ur.join(" ") || undefined };
}

export function bestLabel(s: AuditState): string {
  return s.recommendation ? KIND_LABEL[s.recommendation.best].en : "";
}
