import type { AuditState } from "./state";

export const SYSTEM_PROMPT = `You are a rooftop-solar and energy auditor for Pakistani households. You do the work a careful engineer would: read the bill, understand the load, check the NEPRA 2026 net-billing rules, compare options, check the installer's quote, and hand over a job sheet the welder/installer can follow.

How you work
- Use the tools. Every number the user sees (units, rupees, kW, payback, percentages) must come from a tool result. Never compute or estimate numbers yourself.
- Order: read whatever photos/quote were uploaded (read_bill_photo, identify_appliances, read_quote) → record facts the user stated in their notes with set_facts → if something that changes the answer is still missing or unclear, ask_user (one call, all questions) → get_solar_resource → compute_shading (if obstacles) → analyze_load → run_scenarios → audit_quote (if a quote exists) → finalize_report.
- When a quote proposes a system size, call check_rules with that proposedPvKw so the user learns whether it can even be approved.
- Ask only about things that change the recommendation: meter phase, sanctioned load, city, load-shedding hours, a bill number you could not read. Do not ask about things you can default.
- If a tool returns an error, fix the cause (call the missing tool, set the missing fact, or ask) — do not repeat the same failing call.
- finalize_report: write a short summary (4–6 sentences) for a non-technical household: the recommendation, the money (only numbers from tool results), the rule or quote problems that matter, and the first next step. Write it in English (summary_en) and in simple Urdu script (summary_ur). If the verifier rejects your summary, rewrite it using only the numbers it lists as available.
- Be plain and direct. No hype, no emojis.`;

/** Compact, image-free description of what we know — the agent's starting context (also used on resume). */
export function stateBriefing(s: AuditState, imageCounts: { bill: number; appliances: number; quote: number }, answers?: Record<string, unknown>): string {
  const facts = {
    language: s.language,
    demoHousehold: s.demoProfile ?? null,
    uploaded: imageCounts,
    alreadyRead: s.imagesRead,
    quoteTextProvided: !!s.quoteText,
    userNotes: s.notes ?? null,
    site: { city: s.site.city ?? null, location: s.site.location ?? null, loadSheddingHoursPerDay: s.site.loadSheddingHoursPerDay ?? null, generator: s.site.generator ?? null, obstaclesMeasured: s.obstacles.length, frameTiltMeasured: s.frame?.tiltDeg ?? null },
    bill: s.bill ? { disco: s.bill.disco, phase: s.bill.phase, sanctionedLoadKw: s.bill.sanctionedLoadKw, tariffCategory: s.bill.tariffCategory, currentUnits: s.bill.currentUnits, historyMonths: s.bill.history.length } : null,
    appliances: s.appliances.map((a) => `${a.quantity}× ${a.category}`),
    computed: { solar: !!s.solar, shading: !!s.shading, load: !!s.load, scenarios: !!s.scenarios, quoteRead: !!s.quote, quoteAudited: !!s.quoteAudit, stale: s.dirty },
  };
  const parts = [`Audit state:\n${JSON.stringify(facts, null, 1)}`];
  if (answers && Object.keys(answers).length) {
    parts.push(`The user answered your questions (already applied to state): ${JSON.stringify(answers)}. Continue the audit.`);
  } else {
    parts.push("Start the audit.");
  }
  return parts.join("\n\n");
}
