import { z } from "zod";
import { Language, Msg } from "./common";
import { Bill, BillCheck, BillSummary, MeterPhase } from "./bill";
import { ApplianceSwap, LoadProfile } from "./load";
import { FrameMeasurement, Generator, GeoPoint, RoofType, Site, SolarResource } from "./site";
import { Obstacle, ShadingResult } from "./shading";
import { Recommendation, RuleCheck, ScenarioResult, SystemDesign } from "./scenario";
import { Quote, QuoteAudit } from "./quote";
import { MarketLookupResult } from "./market";

// ───────────────────────── Provider / BYOK ─────────────────────────

export const AiProvider = z.enum(["gemini", "anthropic"]);
export type AiProvider = z.infer<typeof AiProvider>;

/**
 * BYOK travels per request in headers, never in the body, never persisted, never logged:
 *   x-ai-provider: gemini | anthropic
 *   x-ai-key:      <user key>   (optional; server env key used if absent)
 */
export const BYOK_HEADERS = { provider: "x-ai-provider", key: "x-ai-key" } as const;

// ───────────────────────── Inputs ─────────────────────────

/** Images are sent inline (base64, client-downscaled to ≤1600px long edge, ≤1.5 MB each). */
export const ImageInput = z.object({
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  base64: z.string().max(2_100_000),
  label: z.string().max(200).optional(),
});
export type ImageInput = z.infer<typeof ImageInput>;

export const QuickBillInput = z.object({
  currentUnits: z.number().positive().max(20000).optional(),
  sanctionedLoadKw: z.number().positive().max(500).optional(),
  phase: MeterPhase.optional(),
});
export type QuickBillInput = z.infer<typeof QuickBillInput>;

const SiteInput = z.object({
  location: GeoPoint.optional(),
  city: z.string().max(80).optional(),
  disco: Site.shape.disco,
  roofType: RoofType.optional(),
  usableRoofAreaM2: z.number().positive().optional(),
  panelAzimuthDeg: z.number().optional(),
  panelTiltDeg: z.number().optional(),
  structureHeightM: z.number().nonnegative().optional(),
  loadSheddingHoursPerDay: z.number().min(0).max(24).optional(),
  generator: Generator.optional(),
  budgetPkr: z.number().nonnegative().max(100_000_000).optional(),
});

export const AuditInput = z.object({
  language: Language.default("en"),
  billImages: z.array(ImageInput).max(3).default([]),
  applianceImages: z.array(ImageInput).max(12).default([]),
  quoteImages: z.array(ImageInput).max(3).default([]),
  /**
   * Roof photos taken from the middle of the roof. `label` carries the direction the camera faced:
   * "roof:E" | "roof:S" | "roof:W" | "roof:N". The vision tool turns them into estimated obstacles.
   */
  roofImages: z.array(ImageInput).max(4).default([]),
  /** Pasted quote / OLX / FB Marketplace ad text. */
  quoteText: z.string().max(8000).optional(),
  /** Partial site WITHOUT defaults — unset fields stay unset so the agent knows to ask. */
  site: SiteInput.default({}),
  obstacles: z.array(Obstacle).max(20).default([]),
  frame: FrameMeasurement.optional(),
  /** Typed-in bill basics for users without a bill photo. Treated as user-confirmed. */
  bill: QuickBillInput.optional(),
  /** Free text from the user, e.g. "3 ACs, 8 hours load shedding in summer". */
  notes: z.string().max(4000).optional(),
  /** Use the built-in demo household instead of uploads (stage fallback). */
  demoProfile: z.string().max(64).optional(),
});
export type AuditInput = z.infer<typeof AuditInput>;

// ───────────────────────── Questions (agent → user) ─────────────────────────

export const AgentQuestion = z.object({
  id: z.string(),
  field: z.string(), // dotted path the answer fills, e.g. "bill.phase", "site.loadSheddingHoursPerDay"
  prompt: Msg,
  kind: z.enum(["choice", "number", "text", "confirm"]),
  options: z.array(z.object({ value: z.string(), label: Msg })).optional(),
  unit: z.string().optional(),
  suggested: z.union([z.string(), z.number(), z.boolean()]).optional(),
});
export type AgentQuestion = z.infer<typeof AgentQuestion>;

export const AnswerValue = z.union([z.string().max(2000), z.number(), z.boolean()]);
export type AnswerValue = z.infer<typeof AnswerValue>;

// ───────────────────────── Outputs ─────────────────────────

export const JobSheet = z.object({
  panelCount: z.number().int().nonnegative(),
  panelWatt: z.number().nonnegative(),
  tiltDeg: z.number(),
  azimuthDeg: z.number(),
  /** Minimum frame height above roof to clear parapet/obstacle shade, metres. */
  minFrameHeightM: z.number().nonnegative(),
  rowSpacingM: z.number().nonnegative().optional(),
  inverter: z.string(),
  battery: z.string().optional(),
  dcCableMm2: z.number().positive(),
  acCableMm2: z.number().positive(),
  dcBreakerA: z.number().positive(),
  acBreakerA: z.number().positive(),
  spdRequired: z.boolean(),
  earthing: Msg,
  steps: z.array(Msg),
});
export type JobSheet = z.infer<typeof JobSheet>;

export const VerifierIssue = z.object({
  code: z.string(),
  severity: z.enum(["error", "warn"]),
  message: z.string(),
  path: z.string().optional(),
});
export type VerifierIssue = z.infer<typeof VerifierIssue>;

/** What the AI saw in the roof photos (obstacles themselves go into shading.obstacles). */
export const RoofScan = z.object({
  shade: z.enum(["clear", "some", "heavy"]),
  photos: z.number().int().nonnegative(),
  obstaclesFound: z.number().int().nonnegative(),
  notes: z.array(z.string().max(200)).max(6),
});
export type RoofScan = z.infer<typeof RoofScan>;

export const AuditReport = z.object({
  id: z.string(),
  createdAt: z.string(),
  language: Language,
  provider: AiProvider,
  bill: Bill.optional(),
  billCheck: BillCheck.optional(),
  /** Units, heaviest months, peak/off-peak, when to use / avoid, slab tips. */
  billSummary: BillSummary.optional(),
  load: LoadProfile,
  swaps: z.array(ApplianceSwap),
  site: Site,
  solar: SolarResource,
  shading: ShadingResult.optional(),
  roofScan: RoofScan.optional(),
  rules: z.array(RuleCheck),
  scenarios: z.array(ScenarioResult),
  recommendation: Recommendation,
  design: SystemDesign.optional(),
  quote: Quote.optional(),
  quoteAudit: QuoteAudit.optional(),
  jobSheet: JobSheet.optional(),
  /** Echo of the user's budget (same as site.budgetPkr); fit details in recommendation.budget. */
  budgetPkr: z.number().nonnegative().optional(),
  /** Live FB Marketplace / OLX / Daraz checks for the recommended design's parts. */
  market: z.array(MarketLookupResult).optional(),
  /** One sentence, ≤120 chars (en) / ≤160 (ur). */
  summary: Msg, // LLM prose — must not introduce numbers absent from the structured fields
  verifier: z.object({ passed: z.boolean(), rounds: z.number().int(), issues: z.array(VerifierIssue) }),
});
export type AuditReport = z.infer<typeof AuditReport>;

// ───────────────────────── Streaming events (POST /api/agent → NDJSON) ─────────────────────────

export const AgentEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("started"), auditId: z.string(), provider: AiProvider }),
  z.object({ type: z.literal("thinking"), text: z.string() }),
  z.object({
    type: z.literal("tool_call"),
    callId: z.string(),
    tool: z.string(),
    input: z.unknown(),
  }),
  z.object({
    type: z.literal("tool_result"),
    callId: z.string(),
    tool: z.string(),
    ok: z.boolean(),
    summary: z.string(), // one line for the trace panel
    durationMs: z.number(),
    output: z.unknown().optional(),
  }),
  z.object({ type: z.literal("question"), questions: z.array(AgentQuestion) }),
  z.object({
    type: z.literal("verifier"),
    round: z.number().int(),
    passed: z.boolean(),
    issues: z.array(VerifierIssue),
  }),
  z.object({ type: z.literal("report"), report: AuditReport }),
  z.object({ type: z.literal("error"), message: z.string(), retryable: z.boolean() }),
  z.object({ type: z.literal("done"), status: z.enum(["complete", "awaiting_user", "failed"]) }),
]);
export type AgentEvent = z.infer<typeof AgentEvent>;

/**
 * POST /api/agent
 *  - start:  { input }
 *  - resume: { auditId, answers }   (after a "question" event + done:awaiting_user)
 * Response: application/x-ndjson, one AgentEvent per line.
 */
export const AgentRequest = z.union([
  z.object({ input: AuditInput }),
  z.object({
    auditId: z.string().max(64),
    answers: z.record(z.string().max(64), AnswerValue).refine((o) => Object.keys(o).length <= 12, "at most 12 answers"),
  }),
]);
export type AgentRequest = z.infer<typeof AgentRequest>;

/** GET /api/audit/[id] */
export const AuditRecord = z.object({
  id: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  status: z.enum(["running", "awaiting_user", "complete", "failed"]),
  pendingQuestions: z.array(AgentQuestion).default([]),
  report: AuditReport.optional(),
  /** Trace kept for the UI replay; tool outputs trimmed. Images are never stored. */
  events: z.array(AgentEvent).default([]),
});
export type AuditRecord = z.infer<typeof AuditRecord>;
