/**
 * Agent loop. Two planners drive the same tools:
 *  - LLM planner (Gemini or Claude tool calling) — the normal path;
 *  - offline planner (fixed order) — when no key is configured or the LLM fails mid-run,
 *    so the stage demo never stalls.
 * Emits AgentEvents (streamed as NDJSON) and persists AuditRecord + AuditState.
 */
import {
  AuditInput,
  AuditReport,
  type AgentEvent,
  type AgentQuestion,
  type AgentRequest,
  type AiProvider,
  type AnswerValue,
  type AuditRecord,
  type ImageInput,
  type LookupMarket,
  type Msg,
} from "@/contracts";
import { hasErrors, verifyReport } from "@/engine/verify";
import { LlmError, type ChatSession, type LlmClient, type ToolCall, type ToolResult, type ToolSpec } from "@/llm";
import type { AuditStore } from "@/db";
import { getDemoProfile } from "./demo";
import { applyFact, applyQuickBill, missingFactQuestions } from "./facts";
import { SYSTEM_PROMPT, stateBriefing } from "./prompts";
import { assembleReport, templateSummary } from "./report";
import { newState, type AuditState } from "./state";
import { marketQueriesFor, marketTool, toolByName, TOOLS, type ToolContext, type ToolOutcome } from "./tools";

const MAX_LLM_TURNS = 16;
const MAX_TOOL_CALLS_PER_TURN = 8;
const MAX_TOOL_CALLS_TOTAL = 40;
const MAX_SUMMARY_ROUNDS = 2;

export interface RunOptions {
  store: AuditStore;
  provider: AiProvider;
  llm: LlmClient | null;
  now?: () => Date;
  newId?: () => string;
  signal?: AbortSignal;
  /** Override the live marketplace lookup (tests, offline demos). */
  lookupMarket?: LookupMarket;
}

const FINALIZE: ToolSpec = {
  name: "finalize_report",
  description: "Finish: submit a ONE-sentence headline (summary_en ≤120 chars, summary_ur ≤160 chars). The verifier checks length and every number against the computed results; fix and resubmit if rejected.",
  parameters: {
    type: "object",
    properties: { summary_en: { type: "string" }, summary_ur: { type: "string" } },
    required: ["summary_en", "summary_ur"],
  },
};

export async function* runAgent(req: AgentRequest, opts: RunOptions): AsyncGenerator<AgentEvent> {
  const now = opts.now ?? (() => new Date());
  const iso = () => now().toISOString();
  const events: AgentEvent[] = [];
  const emit = (e: AgentEvent): AgentEvent => {
    events.push(e);
    return e;
  };

  // ── load or create state ──
  let state: AuditState;
  let images: ToolContext["images"] = { bill: [], appliances: [], quote: [], roof: [] };
  let record: AuditRecord;
  let answers: Record<string, AnswerValue> | undefined;

  if ("input" in req) {
    const input = AuditInput.parse(req.input);
    const id = (opts.newId ?? (() => crypto.randomUUID()))();
    state = newState(id, iso(), input.language, opts.provider);
    seedState(state, input);
    images = { bill: input.billImages, appliances: input.applianceImages, quote: input.quoteImages, roof: input.roofImages };
    record = { id, createdAt: state.createdAt, updatedAt: state.createdAt, status: "running", pendingQuestions: [], events: [] };
  } else {
    const prev = await opts.store.getState(req.auditId);
    const prevRec = await opts.store.getRecord(req.auditId);
    if (!prev || !prevRec) {
      yield { type: "error", message: "Audit not found", retryable: false };
      yield { type: "done", status: "failed" };
      return;
    }
    if (prevRec.status !== "awaiting_user") {
      yield { type: "error", message: "This audit is not waiting for answers", retryable: false };
      yield { type: "done", status: "failed" };
      return;
    }
    state = prev;
    state.provider = opts.provider;
    record = { ...prevRec, status: "running" };
    // Only answers to questions we actually asked reach state or the LLM.
    answers = Object.fromEntries(Object.entries(req.answers).filter(([qid]) => qid in state.asked));
    for (const [qid, value] of Object.entries(answers)) {
      const q = state.asked[qid];
      state.answers[qid] = value;
      const err = applyFact(state, q.field, value);
      if (err) yield emit({ type: "thinking", text: `Could not use answer to "${q.prompt.en}": ${err}` });
    }
    record.pendingQuestions = [];
  }

  yield emit({ type: "started", auditId: state.id, provider: opts.provider });

  const ctx: ToolContext = { state, llm: opts.llm, images, signal: opts.signal, lookupMarket: opts.lookupMarket };
  let outcome: "complete" | "awaiting_user" | "failed" = "failed";
  let finalReport: AuditReport | undefined;
  let pending: AgentQuestion[] = [];

  /** Execute one tool with tracing. */
  async function* exec(call: ToolCall): AsyncGenerator<AgentEvent, ToolOutcome> {
    yield emit({ type: "tool_call", callId: call.id, tool: call.name, input: call.args });
    const t0 = Date.now();
    let res: ToolOutcome;
    try {
      if (call.name === FINALIZE.name) res = finalize(call.args, round++);
      else {
        const tool = toolByName(call.name);
        res = tool ? await tool.run(call.args, ctx) : { ok: false, summary: `Unknown tool ${call.name}`, output: { error: "unknown tool" } };
      }
    } catch (e) {
      if (e instanceof LlmError) throw e;
      res = { ok: false, summary: `${call.name} failed: ${(e as Error).message}`, output: { error: (e as Error).message } };
    }
    for (const ev of res.events ?? []) yield emit(ev);
    yield emit({ type: "tool_result", callId: call.id, tool: call.name, ok: res.ok, summary: res.summary, durationMs: Date.now() - t0, output: res.output });
    // Every sized design gets priced on the live marketplaces, whichever planner is driving.
    if (call.name === "run_scenarios" && res.ok) {
      const checked = yield* autoMarket();
      if (checked.length) res = { ...res, output: { ...(res.output as object), marketChecked: checked } };
    }
    return res;
  }

  /** Price the recommended design's panels / inverter / battery on FB Marketplace, OLX and Daraz (in parallel). */
  async function* autoMarket(): AsyncGenerator<AgentEvent, string[]> {
    const d = state.design;
    if (!d) return [];
    const key = `${d.panelWatt}x${d.panelCount}|${d.inverterType}${d.inverterKw}|${d.batteryChemistry}${d.batteryKwhNominal}`;
    if (state.marketFor === key) return [];
    state.marketFor = key;
    const queries = marketQueriesFor(d);
    const ids = queries.map((_, i) => `auto-market-${round}-${i}`);
    for (const [i, q] of queries.entries()) yield emit({ type: "tool_call", callId: ids[i], tool: marketTool.name, input: q });
    const t0 = Date.now();
    const results = await Promise.all(
      queries.map((q) => marketTool.run(q, ctx).catch((e: Error): ToolOutcome => ({ ok: false, summary: `lookup_market failed: ${e.message}`, output: null }))),
    );
    for (const [i, r] of results.entries()) {
      yield emit({ type: "tool_result", callId: ids[i], tool: marketTool.name, ok: r.ok, summary: r.summary, durationMs: Date.now() - t0, output: r.output });
    }
    return results.map((r) => r.summary);
  }

  let round = 1;
  function finalize(args: Record<string, unknown>, r: number): ToolOutcome {
    const summary: Msg = {
      en: String(args.summary_en ?? "").slice(0, 4000),
      ur: args.summary_ur ? String(args.summary_ur).slice(0, 4000) : undefined,
    };
    const body = assembleReport(state, summary);
    if (typeof body === "string") return { ok: false, summary: `Cannot finalize: ${body}`, output: { error: body } };
    let issues = verifyReport(body);
    const events: AgentEvent[] = [{ type: "verifier", round: r, passed: !hasErrors(issues), issues }];
    const summaryErrors = issues.filter((i) => i.code === "UNGROUNDED_NUMBER" || i.code === "SUMMARY_TOO_LONG");
    let final = body;
    if (summaryErrors.length) {
      if (r < MAX_SUMMARY_ROUNDS && opts.llm) {
        return {
          ok: false,
          summary: `Verifier rejected the summary: ${summaryErrors.map((i) => i.code).join(", ")}`,
          output: { rejected: summaryErrors.map((i) => i.message), availableNumbers: keyNumbers(state) },
          events,
        };
      }
      // Fall back to the deterministic summary and re-verify.
      final = { ...body, summary: templateSummary(state) };
      issues = verifyReport(final);
      events.push({ type: "verifier", round: r + 1, passed: !hasErrors(issues), issues });
    }
    finalReport = AuditReport.parse({ ...final, verifier: { passed: !hasErrors(issues), rounds: events.length + r - 1, issues } });
    return {
      ok: true,
      summary: `Report verified${hasErrors(issues) ? " with errors" : ""}: ${issues.filter((i) => i.severity === "warn").length} warning(s)`,
      output: { passed: !hasErrors(issues) },
      finalized: true,
      events,
    };
  }

  // ── run a planner ──
  let persisted = false;
  try {
  try {
    if (opts.llm) {
      try {
        const res = yield* llmPlanner(opts.llm, answers);
        if (res === "fallback") {
          yield emit({ type: "thinking", text: "Finishing with the deterministic planner." });
          yield* offlinePlanner();
        }
      } catch (e) {
        if (!(e instanceof LlmError)) throw e;
        yield emit({ type: "error", message: `${e.message} — continuing with the offline planner`, retryable: e.retryable });
        yield* offlinePlanner();
      }
    } else {
      yield emit({ type: "thinking", text: "No AI key configured — running the offline planner (photos cannot be read)." });
      yield* offlinePlanner();
    }
    if (pending.length) outcome = "awaiting_user";
    else if (finalReport) outcome = "complete";
  } catch (e) {
    yield emit({ type: "error", message: `Audit failed: ${(e as Error).message}`, retryable: true });
    outcome = "failed";
  }

  // Persist before the final events so a client that reads "done" can immediately GET the audit.
  await persist();
  if (finalReport) yield emit({ type: "report", report: finalReport });
  if (pending.length) yield emit({ type: "question", questions: pending });
  yield emit({ type: "done", status: outcome });
  } finally {
    // Runs even if the client disconnected mid-stream (generator returned early).
    if (!persisted) await persist();
  }

  // ── persist (images/keys never included); each write independent so one failure can't lose the other ──
  async function persist() {
    persisted = true;
    record = {
      ...record,
      updatedAt: iso(),
      status: outcome,
      pendingQuestions: pending,
      report: finalReport ?? record.report,
      events: [...record.events, ...events.map(trimEvent)].slice(-400),
    };
    try {
      await opts.store.saveRecord(record);
    } catch (e) {
      console.error("audit record save failed", (e as Error).message);
    }
    try {
      await opts.store.saveState(state);
    } catch (e) {
      console.error("audit state save failed", (e as Error).message);
    }
  }

  // ───────────── planners (closures over state/emit) ─────────────

  async function* llmPlanner(llm: LlmClient, ans?: Record<string, AnswerValue>): AsyncGenerator<AgentEvent, "done" | "fallback"> {
    const tools: ToolSpec[] = [...TOOLS.map(({ name, description, parameters }) => ({ name, description, parameters })), FINALIZE];
    const session: ChatSession = llm.startSession({ system: SYSTEM_PROMPT, tools });
    let turn = await session.send([
      { type: "text", text: stateBriefing(state, { bill: images.bill.length, appliances: images.appliances.length, quote: images.quote.length, roof: images.roof.length }, ans) },
    ]);
    let nudged = false;
    let totalCalls = 0;
    for (let i = 0; i < MAX_LLM_TURNS; i++) {
      if (turn.text.trim()) yield emit({ type: "thinking", text: turn.text.trim().slice(0, 600) });
      if (turn.stop === "refusal") return "fallback";
      if (turn.toolCalls.length === 0) {
        if (finalReport || pending.length) return "done";
        if (nudged) return "fallback";
        nudged = true;
        turn = await session.send([{ type: "text", text: "Continue: call the remaining tools and finish with finalize_report." }]);
        continue;
      }
      const results: ToolResult[] = [];
      const calls = turn.toolCalls.slice(0, MAX_TOOL_CALLS_PER_TURN);
      totalCalls += calls.length;
      if (totalCalls > MAX_TOOL_CALLS_TOTAL) return "fallback";
      for (const call of turn.toolCalls.slice(MAX_TOOL_CALLS_PER_TURN)) {
        // Every tool_use needs a result; skipped ones are reported as errors.
        results.push({ id: call.id, name: call.name, output: JSON.stringify({ error: "too many tool calls in one turn" }), isError: true });
      }
      for (const call of calls) {
        const res = yield* exec(call);
        results.push({ id: call.id, name: call.name, output: JSON.stringify(res.output).slice(0, 12000), isError: !res.ok });
        if (res.questions) pending = res.questions;
      }
      if (finalReport) return "done";
      if (pending.length) return "done";
      turn = await session.sendToolResults(results);
    }
    return finalReport || pending.length ? "done" : "fallback";
  }

  async function* offlinePlanner(): AsyncGenerator<AgentEvent, void> {
    let n = 0;
    const call = (name: string, args: Record<string, unknown> = {}) => exec({ id: `plan-${++n}`, name, args });
    if (images.bill.length && opts.llm && !state.imagesRead.bill) yield* call("read_bill_photo");
    if (state.demoProfile && state.bill) yield* call("read_bill_photo");
    if (images.appliances.length && opts.llm && !state.imagesRead.appliances) yield* call("identify_appliances");
    if ((state.quoteText || (images.quote.length && opts.llm)) && !state.quote) yield* call("read_quote");
    if (images.roof.length && opts.llm && !state.imagesRead.roof) yield* call("scan_roof_photos");
    const missing = missingFactQuestions(state);
    if (missing.length) {
      const res = yield* call("ask_user", { questions: [] });
      if (res.questions) pending = res.questions;
      return;
    }
    yield* call("get_solar_resource");
    if (state.obstacles.length) yield* call("compute_shading");
    yield* call("analyze_load");
    yield* call("run_scenarios");
    if (state.quote) {
      const panels = state.quote.items.filter((i) => i.kind === "panel");
      const quotedKw = panels.reduce((s, p) => s + ((p.spec.watts ?? 0) * p.quantity) / 1000, 0);
      if (quotedKw > 0 && state.bill) yield* call("check_rules", { proposedPvKw: Math.round(quotedKw * 100) / 100 });
      yield* call("audit_quote");
    }
    const t = templateSummary(state);
    round = MAX_SUMMARY_ROUNDS; // deterministic summary: no LLM rewrite rounds
    yield* call("finalize_report", { summary_en: t.en, summary_ur: t.ur ?? "" });
  }
}

/** Seed a fresh state from the request input (and the demo household if requested). */
function seedState(s: AuditState, input: AuditInput) {
  const demo = getDemoProfile(input.demoProfile);
  if (demo) {
    s.demoProfile = demo.id;
    s.bill = demo.bill;
    s.appliances = demo.appliances.map((a) => ({ ...a }));
    s.site = { ...demo.site };
    s.obstacles = demo.obstacles;
    s.solar = demo.solar; // offline climatology; get_solar_resource reuses it
    s.quoteText = demo.quote.rawText;
    s.notes = demo.notes;
  }
  const site = input.site ?? {};
  s.site = { ...s.site, ...Object.fromEntries(Object.entries(site).filter(([, v]) => v !== undefined)) };
  if (input.obstacles.length) s.obstacles = input.obstacles;
  if (input.frame) s.frame = input.frame;
  if (input.notes) s.notes = [s.notes, input.notes].filter(Boolean).join("\n");
  if (input.quoteText) s.quoteText = input.quoteText;
  applyQuickBill(s, input.bill);
}

/** Numbers the LLM may quote, offered when the verifier rejects a summary. */
function keyNumbers(s: AuditState): Record<string, number | null> {
  const best = s.scenarios?.find((x) => x.kind === s.recommendation?.best);
  const swaps = s.scenarios?.find((x) => x.kind === "appliance_swaps_only");
  return {
    capexPkr: best?.capexPkr ?? null,
    annualNetSavingsPkr: best?.annualNetSavingsPkr ?? null,
    paybackYears: best?.paybackYears ?? null,
    tenYearNetPkr: best?.tenYearNetPkr ?? null,
    pvKw: best?.design?.pvKw ?? null,
    panelCount: best?.design?.panelCount ?? null,
    batteryKwhNominal: best?.design?.batteryKwhNominal ?? null,
    outageHoursCoveredPerDay: best?.energy.outageHoursCoveredPerDay ?? null,
    annualGridBillBeforePkr: best?.annualGridBillBeforePkr ?? null,
    annualGridBillAfterPkr: best?.annualGridBillAfterPkr ?? null,
    swapsCapexPkr: swaps?.capexPkr ?? null,
    swapsAnnualSavingsPkr: swaps?.annualNetSavingsPkr ?? null,
    swapsPaybackYears: swaps?.paybackYears ?? null,
    sanctionedLoadKw: s.bill?.sanctionedLoadKw ?? null,
    tiltDeg: s.design?.tiltDeg ?? null,
    shadingLossPct: s.shading ? Math.round(s.shading.annualLossPct * 10) / 10 : null,
  };
}

/** Keep stored traces small: drop big tool outputs and tool inputs that might echo long text. */
function trimEvent(e: AgentEvent): AgentEvent {
  if (e.type === "tool_result") {
    const size = JSON.stringify(e.output ?? null).length;
    return size > 4000 ? { ...e, output: undefined } : e;
  }
  if (e.type === "report") return { type: "thinking", text: "report generated" };
  return e;
}

export type { ImageInput };
