/**
 * Vision extraction (one-shot LLM calls, images never enter the agent loop's transcript).
 * Output is parsed, schema-validated and normalised; anything uncertain is reported, not guessed.
 */
import { z } from "zod";
import {
  ApplianceCategory,
  ApplianceDetection,
  Bill,
  BillExtraction,
  Disco,
  ImageInput,
  MeterPhase,
  Obstacle,
  Quote,
  QuoteLineItem,
  TariffCategory,
} from "@/contracts";
import { parseJsonObject, type LlmClient, type UserPart } from "@/llm";

const img = (i: ImageInput): UserPart => ({ type: "image", mimeType: i.mimeType, base64: i.base64 });

async function jsonCall<T>(llm: LlmClient, system: string, parts: UserPart[], schema: z.ZodType<T>): Promise<T> {
  let lastErr = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const extra: UserPart[] = attempt === 0 ? [] : [{ type: "text", text: `Your previous answer was invalid (${lastErr}). Reply with ONLY the JSON object.` }];
    const text = await llm.generateJson({ system, parts: [...parts, ...extra] });
    try {
      return schema.parse(parseJsonObject(text));
    } catch (e) {
      lastErr = e instanceof z.ZodError ? e.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : (e as Error).message;
    }
  }
  throw new Error(`could not parse model output: ${lastErr}`);
}

// ───────────────────────── Bill ─────────────────────────

const BILL_SYSTEM = `You read Pakistani electricity bills (IESCO, LESCO, GEPCO, FESCO, MEPCO, PESCO, HESCO, SEPCO, QESCO, TESCO, HAZECO, K-Electric).
Return ONE JSON object, no prose:
{
 "disco": one of ${Disco.options.join("|")} or null,
 "billingMonth": "YYYY-MM" or null,
 "tariffCode": string as printed (e.g. "A-1a(01)") or null,
 "tariffCategory": "residential_protected"|"residential_unprotected"|"residential_tou"|"commercial"|"unknown",
 "phase": "single"|"three"|"unknown",   // from "Phase" field, or 3 meter multipliers; never guess
 "sanctionedLoadKw": number or null,    // "Sanctioned Load" / "Load" in kW
 "connectedLoadKw": number or null,
 "readingDays": number or null,
 "currentUnits": number or null,        // units consumed this month
 "peakUnits": number or null, "offPeakUnits": number or null,
 "amountPayablePkr": number or null,    // payable within due date
 "referenceLast4": last 4 digits of the reference/account number, or null,
 "history": [{"month":"YYYY-MM","units":number,"billAmountPkr":number|null}],  // the 12-month history table, oldest first
 "existingNetMetering": boolean,        // true only if the bill shows export/net-metering units
 "fieldConfidence": {"disco":0-1,"billingMonth":0-1,"tariffCategory":0-1,"phase":0-1,"sanctionedLoadKw":0-1,"currentUnits":0-1,"peakUnits":0-1,"offPeakUnits":0-1,"amountPayablePkr":0-1,"history":0-1},
 "unreadableFields": [field names you could not read],
 "notes": [short strings about blur, folds, missing parts]
}
Rules: copy numbers exactly as printed; if a value is not legible use null and lower its confidence — never estimate.
Protected = residential with protected marking; TOU = peak/off-peak units shown. Never output the full reference number or the customer's name/address.`;

const RawBill = z.object({
  disco: Disco.nullable().optional(),
  billingMonth: z.string().nullable().optional(),
  tariffCode: z.string().nullable().optional(),
  tariffCategory: TariffCategory.catch("unknown").optional(),
  phase: MeterPhase.catch("unknown").optional(),
  sanctionedLoadKw: z.number().nullable().optional(),
  connectedLoadKw: z.number().nullable().optional(),
  readingDays: z.number().nullable().optional(),
  currentUnits: z.number().nullable().optional(),
  peakUnits: z.number().nullable().optional(),
  offPeakUnits: z.number().nullable().optional(),
  amountPayablePkr: z.number().nullable().optional(),
  referenceLast4: z.string().nullable().optional(),
  history: z
    .array(z.object({ month: z.string(), units: z.number().nullable(), billAmountPkr: z.number().nullable().optional() }))
    .default([]),
  existingNetMetering: z.boolean().default(false),
  fieldConfidence: z.record(z.string(), z.number()).default({}),
  unreadableFields: z.array(z.string()).default([]),
  notes: z.array(z.string()).default([]),
});

const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
const nn = <T>(v: T | null | undefined): T | undefined => (v === null ? undefined : v);

export function normaliseBill(raw: z.infer<typeof RawBill>): BillExtraction {
  const history = raw.history
    .filter((h) => YM.test(h.month) && typeof h.units === "number" && h.units >= 0 && h.units < 20000)
    .map((h) => ({ month: h.month, units: h.units as number, billAmountPkr: nn(h.billAmountPkr) }))
    .slice(-13);
  const last4 = raw.referenceLast4?.replace(/\D/g, "").slice(-4);
  const bill = {
    disco: nn(raw.disco),
    billingMonth: raw.billingMonth && YM.test(raw.billingMonth) ? raw.billingMonth : undefined,
    tariffCode: nn(raw.tariffCode),
    tariffCategory: raw.tariffCategory,
    phase: raw.phase,
    sanctionedLoadKw: raw.sanctionedLoadKw && raw.sanctionedLoadKw > 0 && raw.sanctionedLoadKw <= 500 ? raw.sanctionedLoadKw : undefined,
    connectedLoadKw: nn(raw.connectedLoadKw) ?? undefined,
    readingDays: raw.readingDays && raw.readingDays > 0 && raw.readingDays < 70 ? Math.round(raw.readingDays) : undefined,
    currentUnits: raw.currentUnits !== null && raw.currentUnits !== undefined && raw.currentUnits >= 0 ? raw.currentUnits : undefined,
    peakUnits: nn(raw.peakUnits),
    offPeakUnits: nn(raw.offPeakUnits),
    amountPayablePkr: nn(raw.amountPayablePkr),
    referenceLast4: last4 && last4.length === 4 ? last4 : undefined,
    history,
    existingNetMetering: raw.existingNetMetering,
  };
  const conf: BillExtraction["fieldConfidence"] = {};
  for (const [k, v] of Object.entries(raw.fieldConfidence)) {
    if (k in bill || k === "history") (conf as Record<string, number>)[k] = Math.min(1, Math.max(0, v));
  }
  return BillExtraction.parse({
    bill,
    fieldConfidence: conf,
    unreadableFields: raw.unreadableFields.filter((f) => ["disco", "billingMonth", "tariffCategory", "phase", "sanctionedLoadKw", "currentUnits", "peakUnits", "offPeakUnits", "amountPayablePkr", "history"].includes(f)),
    notes: raw.notes.slice(0, 10),
  });
}

export async function readBillImages(llm: LlmClient, images: ImageInput[]): Promise<BillExtraction> {
  const raw = await jsonCall(llm, BILL_SYSTEM, [...images.map(img), { type: "text", text: "Read this electricity bill." }], RawBill);
  return normaliseBill(raw);
}

/** Fields the agent must get confirmed before using the bill (missing or confidence < 0.7). */
export function billFieldsNeedingConfirmation(x: BillExtraction): string[] {
  const critical = ["phase", "sanctionedLoadKw", "currentUnits", "tariffCategory"] as const;
  const out: string[] = [];
  for (const f of critical) {
    const v = (x.bill as Record<string, unknown>)[f];
    const c = x.fieldConfidence[f] ?? (v === undefined ? 0 : 0.8);
    if (v === undefined || v === "unknown" || c < 0.7) out.push(f);
  }
  if (x.bill.history.length < 6) out.push("history");
  return out;
}

/** Complete a partial bill with defaults; returns null if units are unknown. */
export function completeBill(p: BillExtraction["bill"]): Bill | null {
  if (p.currentUnits === undefined && p.history.length === 0) return null;
  const parsed = Bill.safeParse({
    disco: p.disco ?? "IESCO",
    billingMonth: p.billingMonth ?? p.history[p.history.length - 1]?.month ?? "2026-11",
    tariffCategory: p.tariffCategory ?? "unknown",
    tariffCode: p.tariffCode,
    phase: p.phase ?? "unknown",
    sanctionedLoadKw: p.sanctionedLoadKw ?? 0,
    connectedLoadKw: p.connectedLoadKw,
    readingDays: p.readingDays,
    currentUnits: p.currentUnits ?? p.history[p.history.length - 1]?.units ?? 0,
    peakUnits: p.peakUnits,
    offPeakUnits: p.offPeakUnits,
    amountPayablePkr: p.amountPayablePkr,
    referenceLast4: p.referenceLast4,
    history: p.history,
    existingNetMetering: p.existingNetMetering ?? false,
  });
  return parsed.success ? parsed.data : null;
}

// ───────────────────────── Appliances ─────────────────────────

const APPLIANCE_SYSTEM = `You identify household electrical appliances in photos taken in Pakistani homes.
Return ONE JSON object: {"detections":[{"category":<one of ${ApplianceCategory.options.join("|")}>,"confidence":0-1,"quantityVisible":int,"nameplateWatts":number|null,"brandModel":string|null,"notes":string|null}]}
Rules: pick the category from appearance (e.g. old heavy metal-body ceiling fan with regulator = ceiling_fan_old; slim fan with remote/"inverter"/"DC"/"BLDC" = ceiling_fan_inverter).
Fill nameplateWatts ONLY if a rating plate/sticker is legible in the photo — never estimate wattage. One detection per distinct appliance type.`;

const RawAppliances = z.object({
  detections: z
    .array(
      z.object({
        category: ApplianceCategory.catch("other"),
        confidence: z.number().min(0).max(1).catch(0.5),
        quantityVisible: z.number().int().positive().catch(1),
        nameplateWatts: z.number().positive().nullable().optional(),
        brandModel: z.string().nullable().optional(),
        notes: z.string().nullable().optional(),
      }),
    )
    .default([]),
});

export async function readApplianceImages(llm: LlmClient, images: ImageInput[]): Promise<ApplianceDetection[]> {
  const out: ApplianceDetection[] = [];
  // One call per photo keeps quantities attributable and limits blast radius of a bad image.
  for (const [i, image] of images.entries()) {
    const raw = await jsonCall(llm, APPLIANCE_SYSTEM, [img(image), { type: "text", text: `Photo ${i + 1}${image.label ? ` (${image.label})` : ""}. Identify the appliances.` }], RawAppliances);
    for (const d of raw.detections) {
      out.push(
        ApplianceDetection.parse({
          category: d.category,
          confidence: d.confidence,
          quantityVisible: Math.min(d.quantityVisible, 20),
          nameplateWatts: nn(d.nameplateWatts),
          brandModel: nn(d.brandModel),
          notes: nn(d.notes),
        }),
      );
    }
  }
  return out;
}

// ───────────────────────── Quote / listing ─────────────────────────

const QUOTE_SYSTEM = `You read Pakistani solar installer quotations and OLX / Facebook Marketplace solar ads (English, Urdu or Roman Urdu).
Return ONE JSON object:
{"source":"installer_quote"|"olx_listing"|"fb_marketplace_paste"|"manual","totalPkr":number|null,
 "items":[{"kind":"panel"|"inverter"|"battery"|"structure"|"dc_cable"|"ac_cable"|"dc_breaker"|"ac_breaker"|"spd"|"earthing"|"installation"|"net_billing_fee"|"other",
   "brand":string|null,"model":string|null,"quantity":number,"unitPricePkr":number|null,"totalPricePkr":number|null,
   "spec":{"watts":number|null,"kw":number|null,"kwh":number|null,"ah":number|null,"volts":number|null,"cableMm2":number|null,"ratingA":number|null,"grade":string|null},
   "rawText":the line as written}]}
Rules: one item per line item; "lac/lakh" = 100,000; per-watt panel prices → unitPricePkr = price per panel (Rs/W × watts). Copy what is written; do not add items that are not listed (missing items matter).`;

const RawQuote = z.object({
  source: z.enum(["installer_quote", "olx_listing", "fb_marketplace_paste", "manual"]).catch("installer_quote"),
  totalPkr: z.number().nonnegative().nullable().optional(),
  items: z.array(z.record(z.string(), z.unknown())).default([]),
});

function stripNulls(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripNulls);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, stripNulls(x)]));
  return v;
}

export async function readQuote(llm: LlmClient, images: ImageInput[], text?: string): Promise<Quote> {
  const parts: UserPart[] = [...images.map(img)];
  if (text) parts.push({ type: "text", text: `Quote / ad text:\n"""\n${text.slice(0, 8000)}\n"""` });
  parts.push({ type: "text", text: "Extract the quotation." });
  const raw = await jsonCall(llm, QUOTE_SYSTEM, parts, RawQuote);
  const items = raw.items
    .map((i) => QuoteLineItem.safeParse(stripNulls(i)))
    .filter((r) => r.success)
    .map((r) => r.data);
  return Quote.parse({ source: raw.source, items, totalPkr: nn(raw.totalPkr), rawText: text?.slice(0, 8000) });
}

// ───────────────────────── Roof photos → obstacles ─────────────────────────

const ROOF_SYSTEM = `You look at photos taken from the middle of a Pakistani rooftop to find what could shade solar panels.
Each photo is labelled with the direction the camera faced. Return ONE JSON object, no prose:
{
 "shade": "clear"|"some"|"heavy",   // overall, for panels on this roof
 "obstacles": [{
   "photo": int,                      // 1-based photo number
   "label": string,                   // short, e.g. "neighbour's 2nd floor", "water tank", "tree", "parapet wall"
   "centerXPct": 0-100,               // horizontal centre of the obstacle in the photo (0 = left edge)
   "widthPct": 1-100,                 // how much of the photo's width it covers
   "heightAboveRoofM": number,        // top of the obstacle above THIS roof's surface
   "distanceM": number,               // horizontal distance from the camera
   "confidence": 0-1
 }],
 "notes": [short strings, e.g. "photo 2 is too dark"]
}
Rules: only list things that rise above this roof (walls, tanks, stair rooms, buildings, trees, poles); ignore sky, clouds and things below roof level.
Use visual cues for size: a storey is about 3 m, a door about 2.1 m, a parapet about 1 m, a typical roof water tank 1–1.5 m.
Judge from what you see — if unsure, give your best estimate and lower the confidence. Same object seen in two photos: list it once, in the photo where it is most central.`;

const RawRoof = z.object({
  shade: z.enum(["clear", "some", "heavy"]).catch("some"),
  obstacles: z
    .array(
      z.object({
        photo: z.number().int().positive().catch(1),
        label: z.string().max(120).catch("obstacle"),
        centerXPct: z.number().catch(50),
        widthPct: z.number().catch(10),
        heightAboveRoofM: z.number().catch(0),
        distanceM: z.number().catch(0),
        confidence: z.number().min(0).max(1).catch(0.5),
      }),
    )
    .default([]),
  notes: z.array(z.string()).default([]),
});
export type RawRoofScan = z.infer<typeof RawRoof>;

const FACING: Record<string, number> = { N: 0, E: 90, S: 180, W: 270 };
/** "roof:E" → 90. Unknown labels default to south (where the panels face). */
export function facingFromLabel(label?: string): number {
  const k = label?.match(/roof:([NESW])/i)?.[1]?.toUpperCase();
  return k ? FACING[k] : 180;
}

/** Half the horizontal field of view of a typical phone main camera held upright. */
const HALF_FOV_DEG = 28;
const clampN = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Deterministic conversion of the model's estimates into shading obstacles (wide, honest ranges). */
export function obstaclesFromRoofScan(raw: RawRoofScan, facings: number[]): Obstacle[] {
  const out: Obstacle[] = [];
  for (const [i, o] of raw.obstacles.entries()) {
    if (o.photo < 1 || o.photo > facings.length) continue;
    if (!(o.heightAboveRoofM > 0.2) || !(o.distanceM > 0)) continue;
    const facing = facings[o.photo - 1];
    const offset = ((clampN(o.centerXPct, 0, 100) - 50) / 50) * HALF_FOV_DEG;
    const heightM = Math.round(clampN(o.heightAboveRoofM, 0.3, 40) * 10) / 10;
    const distanceM = Math.round(clampN(o.distanceM, 1, 100) * 10) / 10;
    // Photo estimates are rough: −40 % / +50 %, wider still when the model is unsure.
    const spread = o.confidence >= 0.7 ? 1 : 1.5;
    out.push({
      id: `photo-${i + 1}`,
      label: o.label.slice(0, 120),
      azimuthDeg: Math.round((((facing + offset) % 360) + 360) % 360),
      widthDeg: Math.round(clampN((o.widthPct / 100) * HALF_FOV_DEG * 2, 3, 120)),
      distanceM,
      heightM,
      heightRangeM: [Math.round(heightM * Math.max(0.2, 1 - 0.4 * spread) * 10) / 10, Math.round(heightM * (1 + 0.5 * spread) * 10) / 10],
      measurement: { method: "manual", heightM, distanceM },
      photoRef: `roof photo ${o.photo}`,
    });
  }
  return out.slice(0, 20);
}

export async function readRoofImages(llm: LlmClient, images: ImageInput[]): Promise<{ raw: RawRoofScan; obstacles: Obstacle[] }> {
  const facings = images.map((i) => facingFromLabel(i.label));
  const parts: UserPart[] = [];
  for (const [i, image] of images.entries()) {
    const dir = image.label?.match(/roof:([NESW])/i)?.[1]?.toUpperCase();
    const name = dir ? { N: "north", E: "east (sunrise side)", S: "south (midday sun side)", W: "west (sunset side)" }[dir] : "unknown direction";
    parts.push({ type: "text", text: `Photo ${i + 1}: camera facing ${name}.` }, img(image));
  }
  parts.push({ type: "text", text: "Find everything that could shade solar panels on this roof." });
  const raw = await jsonCall(llm, ROOF_SYSTEM, parts, RawRoof);
  return { raw, obstacles: obstaclesFromRoofScan(raw, facings) };
}

// ───────────────────────── Roof video frames → obstacles + boxes ─────────────────────────

const FRAMES_SYSTEM = `You look at frames from a slow 360° phone video taken from the middle of a Pakistani rooftop, to find what could shade solar panels.
Each frame is labelled with the compass direction the camera faced. Return ONE JSON object, no prose:
{
 "shade": "clear"|"some"|"heavy",
 "obstacles": [{
   "frame": int,                      // 1-based frame number where the object is most central
   "label": string,                   // short: "water tank", "neighbour's 2nd floor", "tree", "stair room"
   "box": {"x": 0-100, "y": 0-100, "w": 1-100, "h": 1-100},  // bounding box, % of frame width/height from top-left
   "heightAboveRoofM": number,        // top of the object above THIS roof's surface
   "distanceM": number,               // horizontal distance from the camera
   "confidence": 0-1
 }],
 "notes": [short strings]
}
Rules: only things that rise above this roof (walls, tanks, stair rooms, buildings, trees, poles); ignore sky and anything below roof level.
Size cues: a storey ≈ 3 m, a door ≈ 2.1 m, a parapet ≈ 1 m, a roof water tank 1–1.5 m. If unsure, estimate and lower confidence.
An object seen in several frames: list it once.`;

const RawFrames = z.object({
  shade: z.enum(["clear", "some", "heavy"]).catch("some"),
  obstacles: z
    .array(
      z.object({
        frame: z.number().int().positive().catch(1),
        label: z.string().max(120).catch("obstacle"),
        box: z.object({ x: z.number().catch(40), y: z.number().catch(30), w: z.number().catch(20), h: z.number().catch(30) }).catch({ x: 40, y: 30, w: 20, h: 30 }),
        heightAboveRoofM: z.number().catch(0),
        distanceM: z.number().catch(0),
        confidence: z.number().min(0).max(1).catch(0.5),
      }),
    )
    .default([]),
  notes: z.array(z.string()).default([]),
});
export type RawFrameScan = z.infer<typeof RawFrames>;

export interface RoofBox {
  frame: number; // 1-based
  label: string;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  heightM: number;
  distanceM: number;
  obstacleId: string;
}

export interface FrameScan {
  shade: "clear" | "some" | "heavy";
  obstacles: Obstacle[];
  boxes: RoofBox[];
  notes: string[];
}

/** Deterministic: model boxes + compass headings → shading obstacles and drawable boxes. */
export function roofScanFromFrames(raw: RawFrameScan, headings: (number | undefined)[]): FrameScan {
  const facings = headings.map((h) => (typeof h === "number" && Number.isFinite(h) ? ((h % 360) + 360) % 360 : 180));
  const clampPct = (v: number) => clampN(v, 0, 100);
  const asRoof: RawRoofScan = {
    shade: raw.shade,
    notes: raw.notes,
    obstacles: raw.obstacles.map((o) => ({
      photo: o.frame,
      label: o.label,
      centerXPct: clampPct(o.box.x + o.box.w / 2),
      widthPct: clampN(o.box.w, 1, 100),
      heightAboveRoofM: o.heightAboveRoofM,
      distanceM: o.distanceM,
      confidence: o.confidence,
    })),
  };
  const obstacles = obstaclesFromRoofScan(asRoof, facings);
  const boxes: RoofBox[] = [];
  for (const ob of obstacles) {
    const i = Number(ob.id.replace("photo-", "")) - 1;
    const o = raw.obstacles[i];
    if (!o) continue;
    const x = clampPct(o.box.x);
    const y = clampPct(o.box.y);
    boxes.push({
      frame: o.frame,
      label: ob.label,
      xPct: x,
      yPct: y,
      wPct: clampN(o.box.w, 1, 100 - x),
      hPct: clampN(o.box.h, 1, 100 - y),
      heightM: ob.heightM,
      distanceM: ob.distanceM,
      obstacleId: ob.id,
    });
  }
  return { shade: raw.shade, obstacles, boxes, notes: raw.notes.map((n) => n.slice(0, 200)).slice(0, 6) };
}

const compassName = (deg: number) => ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"][Math.round((((deg % 360) + 360) % 360) / 45) % 8];

export async function scanRoofFrames(llm: LlmClient, frames: { image: ImageInput; headingDeg?: number }[]): Promise<FrameScan> {
  const parts: UserPart[] = [];
  for (const [i, f] of frames.entries()) {
    const h = f.headingDeg;
    parts.push({ type: "text", text: `Frame ${i + 1}: camera facing ${typeof h === "number" ? `${Math.round(h)}° (${compassName(h)})` : "unknown direction"}.` }, img(f.image));
  }
  parts.push({ type: "text", text: "Find everything that could shade solar panels on this roof, with bounding boxes." });
  const raw = await jsonCall(llm, FRAMES_SYSTEM, parts, RawFrames);
  return roofScanFromFrames(raw, frames.map((f) => f.headingDeg));
}
