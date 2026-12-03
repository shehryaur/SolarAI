import type { AuditState } from "./state";

export const SYSTEM_PROMPT = `You are a rooftop-solar and energy auditor for Pakistani households. You do the work a careful engineer would: read the bill, understand the load, check the NEPRA 2026 net-billing rules, compare options, check the installer's quote, and hand over a job sheet the welder/installer can follow.

How you work
- Use the tools. Every number the user sees (units, rupees, kW, payback, percentages) must come from a tool result. Never compute or estimate numbers yourself.
- Order: read whatever photos/quote were uploaded (read_bill_photo, identify_appliances, read_quote, scan_roof_photos) → record facts the user stated in their notes with set_facts → if something that changes the answer is still missing or unclear, ask_user (one call, all questions) → get_solar_resource → compute_shading (if obstacles) → analyze_load → run_scenarios → audit_quote (if a quote exists) → finalize_report.
- When a quote proposes a system size, call check_rules with that proposedPvKw so the user learns whether it can even be approved.
- Ask only about things that change the recommendation: meter phase, sanctioned load, city, load-shedding hours, a bill number you could not read. Do not ask about things you can default.
- If a tool returns an error, fix the cause (call the missing tool, set the missing fact, or ask) — do not repeat the same failing call.
- Budget: if site.budgetPkr is set, run_scenarios already sizes within it and returns recommendation.budget (fits / shortfall / phased). Respect it; never push an option the user can't afford as the main pick.
- Market: after run_scenarios the system automatically checks live FB Marketplace, OLX and Daraz prices for the recommended panels, inverter and battery (see marketChecked). Call lookup_market yourself only for something else worth pricing.
- finalize_report: ONE plain sentence, max 120 characters in English (summary_en) and 160 in simple Urdu script (summary_ur): the pick and its key money figure. Rules, quote problems, shade and prices have their own sections — do not repeat them. Only numbers from tool results. If the verifier rejects it, shorten it or use only the numbers it lists.
- Be plain and direct. No hype, no emojis.`;

/** Compact, image-free description of what we know — the agent's starting context (also used on resume). */
export function stateBriefing(s: AuditState, imageCounts: { bill: number; appliances: number; quote: number; roof: number }, answers?: Record<string, unknown>): string {
  const facts = {
    language: s.language,
    demoHousehold: s.demoProfile ?? null,
    uploaded: imageCounts,
    alreadyRead: s.imagesRead,
    quoteTextProvided: !!s.quoteText,
    userNotes: s.notes ?? null,
    site: { budgetPkr: s.site.budgetPkr ?? null, city: s.site.city ?? null, location: s.site.location ?? null, loadSheddingHoursPerDay: s.site.loadSheddingHoursPerDay ?? null, generator: s.site.generator ?? null, obstaclesMeasured: s.obstacles.length, frameTiltMeasured: s.frame?.tiltDeg ?? null },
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
