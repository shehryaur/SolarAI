/**
 * Agent tools. Each executor reads/writes AuditState and calls deterministic code
 * (engine / sources / other builder's modules). The LLM only decides order, fills facts and writes prose.
 */
import { AgentQuestion, ApplianceCategory, type AgentEvent, type ImageInput, type LookupMarket, type Obstacle, type PriceCategory, type SystemDesign } from "@/contracts";
import {
  applySwaps,
  buildJobSheet,
  buildLoadProfile,
  checkBill,
  checkRules,
  DEFAULT_PRICES,
  essentialKw,
  estimateAppliancesFromBill,
  findSwaps,
  itemFromDetection,
  ruleContextFromBill,
  runScenarios,
  type ScenarioContext,
} from "@/engine";
import { computeShading } from "@/engine/shading";
import { auditQuote, parseQuoteTextBasic } from "@/engine/quote";
import { estimateHeight } from "@/sensors/heightTrig";
import { getSolarResource } from "@/sources/solar";
import { getPriceSnapshot, lookupMarket } from "@/sources/market";
import type { JsonSchema, LlmClient, ToolSpec } from "@/llm";
import { applyFact, applyQuickBill, completeSite, missingFactQuestions, orderFacts, setApplianceQuantity } from "./facts";
import { getDemoProfile } from "./demo";
import type { AuditState } from "./state";
import { billFieldsNeedingConfirmation, completeBill, readApplianceImages, readBillImages, readQuote, readRoofImages } from "./vision";

export interface ToolContext {
  state: AuditState;
  llm: LlmClient | null;
  images: { bill: ImageInput[]; appliances: ImageInput[]; quote: ImageInput[]; roof: ImageInput[] };
  signal?: AbortSignal;
  /** Injected in tests; defaults to the live FB Marketplace / OLX / Daraz lookup. */
  lookupMarket?: LookupMarket;
}

export interface ToolOutcome {
  ok: boolean;
  /** One line for the trace panel. */
  summary: string;
  /** Data returned to the LLM (kept small). */
  output: unknown;
  /** Set by ask_user: stop the run and wait for answers. */
  questions?: AgentQuestion[];
  /** Set by finalize_report when the report passed verification. */
  finalized?: boolean;
  /** Extra trace events (e.g. verifier rounds). */
  events?: AgentEvent[];
}

type Exec = (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolOutcome>;
interface ToolDef extends ToolSpec {
  run: Exec;
}

const obj = (properties: Record<string, unknown>, required: string[] = []): JsonSchema => ({
  type: "object",
  properties,
  required,
});

const fail = (summary: string, output: unknown = { error: summary }): ToolOutcome => ({ ok: false, summary, output });

// ───────────────────────── perception ─────────────────────────

const readBill: ToolDef = {
  name: "read_bill_photo",
  description: "Read the uploaded electricity bill photo(s): DISCO, tariff, phase, sanctioned load, units, 12-month history. Also cross-checks the printed amount. Call first when bill photos exist.",
  parameters: obj({}),
  async run(_a, ctx) {
    const s = ctx.state;
    if (s.bill && s.demoProfile) {
      s.billCheck = checkBill(s.bill);
      return { ok: true, summary: `Demo bill: ${s.bill.disco}, ${s.bill.phase}-phase, ${s.bill.sanctionedLoadKw} kW, ${s.bill.currentUnits} units`, output: { bill: s.bill, billCheck: s.billCheck } };
    }
    if (s.imagesRead.bill) return { ok: true, summary: "Bill already read", output: { bill: s.bill ?? null, billCheck: s.billCheck ?? null } };
    if (ctx.images.bill.length === 0) return fail("No bill photo uploaded", { bill: s.bill ?? null });
    if (!ctx.llm) return fail("No AI key configured — cannot read photos; ask the user for units, phase and sanctioned load instead");
    const x = await readBillImages(ctx.llm, ctx.images.bill);
    s.imagesRead.bill = true;
    s.billExtraction = x;
    const bill = completeBill(x.bill);
    if (bill) {
      s.bill = bill;
      // Numbers the user typed beat what was read off the photo.
      applyQuickBill(s, s.billInput);
      s.billCheck = checkBill(s.bill);
      if (bill.disco && !s.site.disco) s.site.disco = bill.disco;
      s.dirty = true;
    }
    const needs = billFieldsNeedingConfirmation(x);
    return {
      ok: !!bill,
      summary: bill
        ? `Bill read: ${bill.disco}, ${bill.currentUnits} units, ${bill.phase}-phase, ${bill.sanctionedLoadKw || "?"} kW sanctioned, ${bill.history.length} months history; check ${s.billCheck?.status}${needs.length ? `; unsure: ${needs.join(", ")}` : ""}`
        : "Bill unreadable — no units found",
      output: { bill: s.bill ?? null, unsureFields: needs, billCheck: s.billCheck ?? null, notes: x.notes },
    };
  },
};

const identifyAppliances: ToolDef = {
  name: "identify_appliances",
  description: "Identify appliances in the uploaded photos (category, count, nameplate watts if legible). Wattage comes from a fixed table unless a nameplate is read.",
  parameters: obj({}),
  async run(_a, ctx) {
    const s = ctx.state;
    if (s.imagesRead.appliances) return { ok: true, summary: "Appliance photos already read", output: { appliances: s.appliances } };
    if (ctx.images.appliances.length === 0) {
      return s.appliances.length
        ? { ok: true, summary: `${s.appliances.length} appliance types already known`, output: { appliances: s.appliances } }
        : fail("No appliance photos uploaded");
    }
    if (!ctx.llm) return fail("No AI key configured — cannot read photos");
    const det = await readApplianceImages(ctx.llm, ctx.images.appliances);
    s.imagesRead.appliances = true;
    for (const [i, d] of det.entries()) {
      const existing = s.appliances.find((a) => a.category === d.category);
      if (existing) existing.quantity += d.quantityVisible;
      else s.appliances.push(itemFromDetection(d, `v-${i}-${d.category}`));
    }
    s.dirty = true;
    const lowConf = det.filter((d) => d.confidence < 0.6).map((d) => d.category);
    return {
      ok: true,
      summary: `Found ${det.map((d) => `${d.quantityVisible}× ${d.category}`).join(", ") || "nothing recognisable"}${lowConf.length ? ` (unsure: ${lowConf.join(", ")})` : ""}`,
      output: { detections: det, appliances: s.appliances },
    };
  },
};

const readQuoteTool: ToolDef = {
  name: "read_quote",
  description: "Read the installer quotation / OLX or Facebook Marketplace ad (photo or pasted text) into line items.",
  parameters: obj({}),
  async run(_a, ctx) {
    const s = ctx.state;
    if (s.quote) return { ok: true, summary: `Quote already read: ${s.quote.items.length} items`, output: { quote: s.quote } };
    const demo = getDemoProfile(s.demoProfile);
    if (demo && s.quoteText === demo.quote.rawText) {
      s.quote = demo.quote;
    } else if (ctx.images.quote.length || s.quoteText) {
      if (ctx.llm) {
        try {
          s.quote = await readQuote(ctx.llm, ctx.images.quote, s.quoteText);
        } catch (e) {
          if (!s.quoteText) throw e;
          s.quote = parseQuoteTextBasic(s.quoteText, "installer_quote");
        }
      } else if (s.quoteText) {
        s.quote = parseQuoteTextBasic(s.quoteText, "installer_quote");
      } else return fail("No AI key configured — cannot read quote photo");
      s.imagesRead.quote = true;
    } else return fail("No quote uploaded");
    const q = s.quote!;
    return {
      ok: true,
      summary: `Quote: ${q.items.length} line items${q.totalPkr ? `, total Rs ${q.totalPkr.toLocaleString("en-US")}` : ""}`,
      output: { quote: q },
    };
  },
};

// ───────────────────────── facts & questions ─────────────────────────

const setFacts: ToolDef = {
  name: "set_facts",
  description:
    "Record facts stated by the user (in notes or answers). fields: site.city | site.location ('lat,lng') | site.loadSheddingHoursPerDay | site.usableRoofAreaM2 | site.structureHeightM | site.budgetPkr (upfront rupees) | site.generator.owned | bill.phase | bill.sanctionedLoadKw | bill.tariffCategory | bill.currentUnits | bill.existingNetMetering | appliances.<category> (quantity). Only record what the user actually said.",
  parameters: obj(
    {
      facts: {
        type: "array",
        items: obj({ field: { type: "string" }, value: { type: ["string", "number", "boolean"] } }, ["field", "value"]),
      },
    },
    ["facts"],
  ),
  async run(a, ctx) {
    const facts = Array.isArray(a.facts) ? (a.facts as { field: string; value: string | number | boolean }[]) : [];
    const errors: string[] = [];
    const applied: string[] = [];
    for (const f of orderFacts(facts.slice(0, 20))) {
      const e = applyFact(ctx.state, String(f.field), f.value);
      if (e) errors.push(`${f.field}: ${e}`);
      else applied.push(`${f.field}=${f.value}`);
    }
    return {
      ok: errors.length === 0,
      summary: `Set ${applied.join(", ") || "nothing"}${errors.length ? `; rejected ${errors.length}` : ""}`,
      output: { applied, errors },
    };
  },
};

const askUser: ToolDef = {
  name: "ask_user",
  description:
    "Ask the user for missing facts and pause. Use only for facts that change the result (phase, sanctioned load, city, load-shedding hours, unclear bill numbers). Ask everything you need in ONE call. Each question's field must be one set_facts accepts.",
  parameters: obj(
    {
      questions: {
        type: "array",
        items: obj(
          {
            id: { type: "string" },
            field: { type: "string" },
            prompt_en: { type: "string" },
            prompt_ur: { type: "string" },
            kind: { type: "string", enum: ["choice", "number", "text", "confirm"] },
            options: { type: "array", items: obj({ value: { type: "string" }, label_en: { type: "string" }, label_ur: { type: "string" } }, ["value", "label_en"]) },
            unit: { type: "string" },
          },
          ["id", "field", "prompt_en", "kind"],
        ),
      },
    },
    ["questions"],
  ),
  async run(a, ctx) {
    const raw = Array.isArray(a.questions) ? (a.questions as Record<string, unknown>[]) : [];
    const qs: AgentQuestion[] = [];
    for (const q of raw.slice(0, 6)) {
      const parsed = AgentQuestion.safeParse({
        id: String(q.id ?? `q${qs.length}`).slice(0, 64),
        field: q.field,
        prompt: { en: q.prompt_en, ur: q.prompt_ur },
        kind: q.kind,
        options: Array.isArray(q.options)
          ? (q.options as Record<string, unknown>[]).map((o) => ({ value: String(o.value), label: { en: String(o.label_en ?? o.value), ur: o.label_ur ? String(o.label_ur) : undefined } }))
          : undefined,
        unit: q.unit,
      });
      if (parsed.success) qs.push(parsed.data);
    }
    // Always include deterministic blocking questions the model may have missed.
    for (const m of missingFactQuestions(ctx.state)) if (!qs.some((q) => q.field === m.field)) qs.push(m);
    if (qs.length === 0) return fail("No valid questions");
    for (const q of qs) ctx.state.asked[q.id] = q;
    return { ok: true, summary: `Asked ${qs.length} question(s): ${qs.map((q) => q.field).join(", ")}`, output: { asked: qs.map((q) => q.id) }, questions: qs };
  },
};

// ───────────────────────── analysis ─────────────────────────

const solarTool: ToolDef = {
  name: "get_solar_resource",
  description: "Get monthly sunshine (peak sun hours) for the site from NASA POWER / Open-Meteo, with an offline fallback.",
  parameters: obj({}),
  async run(_a, ctx) {
    const s = ctx.state;
    if (!s.site.location) return fail("Site location unknown — ask for the city");
    if (!s.solar || Math.abs(s.solar.location.lat - s.site.location.lat) > 0.05 || Math.abs(s.solar.location.lng - s.site.location.lng) > 0.05) {
      s.solar = await getSolarResource(s.site.location, { signal: ctx.signal });
      s.dirty = true;
    }
    return {
      ok: true,
      summary: `Sun: ${s.solar.annualAvgPeakSunHours.toFixed(2)} peak-sun-hours/day avg (${s.solar.source})`,
      output: { monthlyPeakSunHours: s.solar.monthlyPeakSunHours.map((v) => Math.round(v * 100) / 100), source: s.solar.source },
    };
  },
};

const scanRoofTool: ToolDef = {
  name: "scan_roof_photos",
  description: "Look at the roof photos (each labelled with the direction it faces) and estimate what could shade the panels: walls, tanks, neighbouring buildings, trees. Adds them as obstacles for compute_shading.",
  parameters: obj({}),
  async run(_a, ctx) {
    const s = ctx.state;
    if (s.imagesRead.roof) return { ok: true, summary: "Roof photos already read", output: { roofScan: s.roofScan ?? null } };
    if (ctx.images.roof.length === 0) return fail("No roof photos uploaded");
    if (!ctx.llm) return fail("No AI key configured — cannot read photos");
    const { raw, obstacles } = await readRoofImages(ctx.llm, ctx.images.roof);
    s.imagesRead.roof = true;
    // Phone-measured obstacles are more accurate; photo estimates only add to them.
    const measured = s.obstacles.filter((o) => !o.id.startsWith("photo-"));
    s.obstacles = [...measured, ...obstacles].slice(0, 20);
    s.roofScan = { shade: raw.shade, photos: ctx.images.roof.length, obstaclesFound: obstacles.length, notes: raw.notes.map((n) => n.slice(0, 200)).slice(0, 6) };
    s.dirty = true;
    return {
      ok: true,
      summary: obstacles.length
        ? `Roof photos: ${raw.shade} shade — ${obstacles.map((o) => `${o.label} ~${o.heightM} m at ${o.azimuthDeg}°`).join(", ")}`
        : `Roof photos: ${raw.shade} shade, nothing tall nearby`,
      output: { shade: raw.shade, obstacles: obstacles.map((o) => ({ label: o.label, azimuthDeg: o.azimuthDeg, heightM: o.heightM, range: o.heightRangeM, distanceM: o.distanceM })), notes: raw.notes },
    };
  },
};

const shadingTool: ToolDef = {
  name: "compute_shading",
  description: "Re-check obstacle heights (phone measurements and roof-photo estimates) and compute monthly shading loss over the year.",
  parameters: obj({}),
  async run(_a, ctx) {
    const s = ctx.state;
    if (!s.site.location) return fail("Site location unknown");
    if (s.obstacles.length === 0) {
      s.shading = undefined;
      return { ok: true, summary: "No obstacles measured — assuming an unshaded roof", output: { annualLossPct: 0 } };
    }
    const corrected: string[] = [];
    const obstacles: Obstacle[] = s.obstacles.map((o) => {
      if (o.measurement.method === "manual") return o;
      try {
        const h = estimateHeight(o.measurement);
        if (Math.abs(h.heightM - o.heightM) / Math.max(o.heightM, 0.1) > 0.1) corrected.push(o.label);
        return { ...o, heightM: h.heightM, distanceM: h.distanceM, heightRangeM: h.heightRangeM };
      } catch {
        return o;
      }
    });
    s.obstacles = obstacles;
    const site = completeSite(s);
    s.shading = computeShading({
      location: site.location,
      panelTiltDeg: site.panelTiltDeg,
      panelAzimuthDeg: site.panelAzimuthDeg,
      structureHeightM: site.structureHeightM,
      obstacles,
      year: Number(s.createdAt.slice(0, 4)),
    });
    s.dirty = true;
    return {
      ok: true,
      summary: `Shading: ${s.shading.annualLossPct.toFixed(1)}% annual loss (up to ${s.shading.annualLossPctHigh.toFixed(1)}% pessimistic)${corrected.length ? `; corrected heights: ${corrected.join(", ")}` : ""}`,
      output: { annualLossPct: s.shading.annualLossPct, annualLossPctHigh: s.shading.annualLossPctHigh, worstMonths: s.shading.worstMonths, obstacles: obstacles.map((o) => ({ label: o.label, heightM: o.heightM, range: o.heightRangeM, distanceM: o.distanceM })) },
    };
  },
};

const loadTool: ToolDef = {
  name: "analyze_load",
  description: "Build the household load profile (monthly kWh, daytime share, peak kW, essentials for outages) and find high-ROI appliance swaps.",
  parameters: obj({}),
  async run(_a, ctx) {
    const s = ctx.state;
    if (!s.bill && s.appliances.length === 0) return fail("No bill or appliances — need units or appliance list");
    // No photos and nothing said: guess a typical appliance mix from the bill so peak load,
    // daytime share and backup needs aren't left at bare defaults. Marked as an estimate.
    let estimated = false;
    if (s.appliances.length === 0 && s.bill) {
      s.appliances = estimateAppliancesFromBill(s.bill);
      estimated = s.appliances.length > 0;
    }
    const ls = s.site.loadSheddingHoursPerDay ?? 0;
    s.load = buildLoadProfile({ appliances: s.appliances, bill: s.bill, loadSheddingHoursPerDay: ls });
    s.swaps = findSwaps(s.appliances, s.load.monthlyKwh, s.bill?.tariffCategory ?? "residential_unprotected");
    const top = s.swaps[0];
    return {
      ok: true,
      summary: `Load: ${Math.round(s.load.annualKwh).toLocaleString("en-US")} kWh/yr (${s.load.monthlyKwhSource}${estimated ? `; appliances estimated from bill: ${s.appliances.map((a) => `${a.quantity}× ${a.category}`).join(", ")}` : ""}), ${Math.round(s.load.daytimeShare * 100)}% daytime, peak ${s.load.peakDemandKw} kW${top ? `; best swap ${top.quantity}× ${top.fromCategory} pays back in ${top.paybackMonths} months` : ""}`,
      output: {
        annualKwh: Math.round(s.load.annualKwh),
        monthlyKwh: s.load.monthlyKwh.map(Math.round),
        source: s.load.monthlyKwhSource,
        daytimeShare: Math.round(s.load.daytimeShare * 100) / 100,
        peakDemandKw: s.load.peakDemandKw,
        essentialKwhPerOutage: s.load.essentialKwhPerOutage,
        swaps: s.swaps,
        appliancesEstimatedFromBill: estimated,
      },
    };
  },
};

const rulesTool: ToolDef = {
  name: "check_rules",
  description: "Check NEPRA 2026 net-billing rules (3-phase requirement, 1× sanctioned-load cap, Rs 8.13 export rate, DISCO approval, TOU meter). Pass proposedPvKw to test a specific system size (e.g. the installer's quote).",
  parameters: obj({ proposedPvKw: { type: "number" } }),
  async run(a, ctx) {
    const s = ctx.state;
    if (!s.bill) return fail("No bill facts — need phase and sanctioned load");
    const pv = typeof a.proposedPvKw === "number" ? a.proposedPvKw : s.design?.pvKw;
    const rules = checkRules({ ...ruleContextFromBill(s.bill), proposedPvKw: pv, exports: true });
    if (typeof a.proposedPvKw !== "number") s.rules = rules;
    const blocks = rules.filter((r) => r.severity === "block");
    return {
      ok: true,
      summary: `Rules${pv ? ` @ ${pv} kW` : ""}: ${blocks.length ? `BLOCKED — ${blocks.map((b) => b.code).join(", ")}` : "no blockers"}; ${rules.filter((r) => r.severity === "warn").length} warnings`,
      output: { rules: rules.map((r) => ({ code: r.code, severity: r.severity, message: r.message.en, source: r.sourceRef })) },
    };
  },
};

const TILTS = [10, 15, 20, 25, 30, 35];

const scenariosTool: ToolDef = {
  name: "run_scenarios",
  description:
    "Compare status quo, appliance swaps, on-grid net billing, hybrid+tubular, hybrid+lithium and generator. Sizes each array for best 10-year value and picks the tilt that maximises value (not kWh). Needs location, sun data and load.",
  parameters: obj({}),
  async run(_a, ctx) {
    const s = ctx.state;
    if (!s.site.location) return fail("Site location unknown");
    if (!s.solar) await solarTool.run({}, ctx);
    if (!s.load || s.dirty) await loadTool.run({}, ctx);
    if (!s.load) return fail("No consumption data");
    const missing = missingFactQuestions(s).filter((q) => q.field !== "site.loadSheddingHoursPerDay");
    if (missing.length) return fail(`Missing facts: ${missing.map((q) => q.field).join(", ")} — ask the user`, { missing: missing.map((q) => q.field) });

    const bill = s.bill;
    const baseSite = completeSite(s);
    const ctxFor = (tilt: number): ScenarioContext => ({
      load: s.load!,
      tariffCategory: bill?.tariffCategory ?? "residential_unprotected",
      phase: bill?.phase ?? "unknown",
      sanctionedLoadKw: bill?.sanctionedLoadKw || 5,
      site: { ...baseSite, panelTiltDeg: tilt },
      solar: s.solar!,
      shadingMonthlyLossPct: s.shading?.monthlyLossPct,
      swaps: s.swaps ?? [],
      essentialKw: essentialKw(s.appliances),
      prices: DEFAULT_PRICES,
    });
    // Start from the conventional tilt (≈ latitude − 5°) and move only for a meaningful gain (>2% of 10-year value),
    // so the answer is stable and explainable rather than chasing rounding noise.
    const conventional = TILTS.reduce((a, b) => (Math.abs(b - (baseSite.location.lat - 5)) < Math.abs(a - (baseSite.location.lat - 5)) ? b : a));
    const tilts = s.confirmed.includes("site.panelTiltDeg") ? [baseSite.panelTiltDeg] : [conventional, ...TILTS.filter((t) => t !== conventional)];
    const val = (x: ReturnType<typeof runScenarios>) => x.scenarios.find((sc) => sc.kind === x.recommendation.best)?.tenYearNetPkr ?? 0;
    let best = { tilt: tilts[0], run: runScenarios(ctxFor(tilts[0])) };
    const baseVal = val(best.run);
    for (const t of tilts.slice(1)) {
      const r = runScenarios(ctxFor(t));
      if (val(r) > Math.max(val(best.run), baseVal + Math.abs(baseVal) * 0.02)) best = { tilt: t, run: r };
    }
    s.site.panelTiltDeg = best.tilt;
    s.scenarios = best.run.scenarios;
    s.recommendation = best.run.recommendation;
    s.design = best.run.bestDesign;
    s.installerSizeComparison = best.run.installerSizeComparison;
    s.rules = bill ? checkRules({ ...ruleContextFromBill(bill), proposedPvKw: s.design?.pvKw, exports: (s.scenarios.find((x) => x.kind === s.recommendation!.best)?.energy.exportedKwh ?? 0) > 0 }) : [];
    s.jobSheet = s.design
      ? buildJobSheet({ design: s.design, latDeg: baseSite.location.lat, threePhase: bill?.phase === "three", obstacles: s.obstacles })
      : undefined;
    if (s.jobSheet && s.frame) {
      const diff = Math.round((s.frame.tiltDeg - s.jobSheet.tiltDeg) * 10) / 10;
      if (Math.abs(diff) >= 2)
        s.jobSheet.steps.unshift({
          en: `Measured frame tilt is ${s.frame.tiltDeg.toFixed(1)}° — ${diff > 0 ? "lower" : "raise"} it by ${Math.abs(diff)}° to reach ${s.jobSheet.tiltDeg}°.`,
          ur: `ناپا گیا جھکاؤ ${s.frame.tiltDeg.toFixed(1)}° ہے — اسے ${Math.abs(diff)}° ${diff > 0 ? "کم" : "زیادہ"} کریں۔`,
        });
    }
    s.dirty = false;
    // Swaps-first variant: how much smaller the array could be after swaps (reported, not chosen).
    const postSwap = s.swaps?.length ? applySwaps(s.appliances, s.swaps) : null;
    const rec = s.recommendation;
    return {
      ok: true,
      summary: `Best: ${rec.best}${s.design ? ` — ${s.design.pvKw} kW${s.design.batteryChemistry !== "none" ? ` + ${s.design.batteryKwhNominal} kWh ${s.design.batteryChemistry}` : ""} at ${best.tilt}° tilt` : ""}; ${s.scenarios.filter((x) => !x.feasible).map((x) => `${x.kind} infeasible`).join(", ") || "all feasible"}`,
      output: {
        recommendation: rec,
        tiltDeg: best.tilt,
        installerSizeComparison: s.installerSizeComparison ?? null,
        swapsChangeAppliances: postSwap ? postSwap.filter((a, i) => a.category !== s.appliances[i]?.category).length : 0,
        scenarios: s.scenarios.map((x) => ({
          kind: x.kind,
          feasible: x.feasible,
          pvKw: x.design?.pvKw ?? null,
          battery: x.design && x.design.batteryChemistry !== "none" ? `${x.design.batteryKwhNominal} kWh ${x.design.batteryChemistry}` : null,
          capexPkr: x.capexPkr,
          annualNetSavingsPkr: x.annualNetSavingsPkr,
          paybackYears: x.paybackYears,
          tenYearNetPkr: x.tenYearNetPkr,
          exportedKwh: x.energy.exportedKwh,
          outageHoursCoveredPerDay: x.energy.outageHoursCoveredPerDay,
          warnings: x.warnings.map((w) => w.en),
        })),
        rules: s.rules.filter((r) => r.severity !== "info").map((r) => ({ code: r.code, severity: r.severity, message: r.message.en })),
      },
    };
  },
};

const quoteAuditTool: ToolDef = {
  name: "audit_quote",
  description: "Audit the installer quote / used listing against safety rules (DC SPD, breakers, cable size, earthing), market prices and the recommended design. Call read_quote first.",
  parameters: obj({}),
  async run(_a, ctx) {
    const s = ctx.state;
    if (!s.quote) return fail("No quote read yet — call read_quote");
    s.quoteAudit = auditQuote(s.quote, { snapshot: getPriceSnapshot(), design: s.design });
    const quotedKw = s.quote.items.find((i) => i.kind === "inverter")?.spec.kw;
    const panels = s.quote.items.filter((i) => i.kind === "panel");
    const quotedPvKw = panels.reduce((sum, p) => sum + ((p.spec.watts ?? 0) * p.quantity) / 1000, 0);
    const quoteRules = s.bill && quotedPvKw > 0 ? checkRules({ ...ruleContextFromBill(s.bill), proposedPvKw: quotedPvKw, exports: true }).filter((r) => r.severity === "block") : [];
    const crit = s.quoteAudit.findings.filter((f) => f.severity === "critical");
    return {
      ok: true,
      summary: `Quote audit: safety ${s.quoteAudit.safetyScore}/100, ${crit.length} critical${quoteRules.length ? `, quoted ${Math.round(quotedPvKw * 100) / 100} kW is NOT approvable (${quoteRules.map((r) => r.code).join(", ")})` : ""}; price ${s.quoteAudit.price.verdict}`,
      output: {
        safetyScore: s.quoteAudit.safetyScore,
        price: s.quoteAudit.price,
        matchesDesign: s.quoteAudit.matchesDesign ?? null,
        quotedPvKw: Math.round(quotedPvKw * 100) / 100,
        quotedInverterKw: quotedKw ?? null,
        legalBlocks: quoteRules.map((r) => ({ code: r.code, message: r.message.en })),
        findings: s.quoteAudit.findings.map((f) => ({ code: f.code, severity: f.severity, message: f.message.en })),
      },
    };
  },
};

const marketTool: ToolDef = {
  name: "lookup_market",
  description: "Look up live panel/inverter/battery prices from Facebook Marketplace, OLX Pakistan, and Daraz.pk (with dated store snapshot fallback). Use when checking prices or listings.",
  parameters: obj({ query: { type: "string" }, category: { type: "string" } }, ["query"]),
  async run(a, ctx) {
    const query = String(a.query ?? "").slice(0, 120);
    if (!query) return fail("query required");
    if (ctx.state.market.length >= 6) return fail("Market lookup limit reached for this audit — use the results you have");
    const r = await (ctx.lookupMarket ?? lookupMarket)(query, {
      category: a.category as never,
      city: ctx.state.site.city,
      timeoutMs: 5000,
      signal: ctx.signal,
    });
    ctx.state.market.push({ ...r, listings: r.listings.slice(0, 8) });
    return {
      ok: true,
      summary: `Market "${query}": ${r.live ? `${r.listings.length} live listings` : "live lookup unavailable, used snapshot"}${r.snapshot ? ` (Rs ${r.snapshot.lowPkr}–${r.snapshot.highPkr} ${r.snapshot.unit})` : ""}`,
      output: {
        live: r.live,
        sources: r.sources ?? null,
        snapshot: r.snapshot ?? null,
        listings: r.listings.slice(0, 6).map((l) => ({
          source: l.source,
          title: l.title,
          pricePkr: l.pricePkr,
          location: l.location,
          condition: l.condition,
          url: l.url,
        })),
      },
    };
  },
};

/** What to price on the live marketplaces for a design: panels, inverter, battery. */
export function marketQueriesFor(d: SystemDesign): { query: string; category: PriceCategory }[] {
  const q: { query: string; category: PriceCategory }[] = [];
  if (d.panelCount > 0) q.push({ query: `${d.panelWatt}W solar panel`, category: "panel_new_tier1" });
  if (d.inverterType !== "none") {
    const kw = Math.max(1, Math.round(d.inverterKw));
    q.push(d.inverterType === "hybrid" ? { query: `${kw}kW hybrid inverter`, category: "inverter_hybrid" } : { query: `${kw}kW on grid inverter`, category: "inverter_on_grid" });
  }
  if (d.batteryChemistry === "lithium") q.push({ query: `${Math.round(d.batteryKwhNominal * 10) / 10}kWh lithium battery`, category: "battery_lithium" });
  if (d.batteryChemistry === "tubular") q.push({ query: "tubular battery 200Ah", category: "battery_tubular" });
  return q;
}
export { marketTool };

// finalize_report is defined in orchestrator.ts (needs report assembly + verifier loop).

export const TOOLS: ToolDef[] = [
  readBill,
  identifyAppliances,
  readQuoteTool,
  scanRoofTool,
  setFacts,
  askUser,
  solarTool,
  shadingTool,
  loadTool,
  rulesTool,
  scenariosTool,
  quoteAuditTool,
  marketTool,
];

export function toolByName(name: string): ToolDef | undefined {
  return TOOLS.find((t) => t.name === name);
}

export { ApplianceCategory, setApplianceQuantity };
