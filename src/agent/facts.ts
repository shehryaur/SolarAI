/** Fact handling shared by the LLM tools and the offline planner: missing-fact questions and answer application. */
import { ApplianceCategory, MeterPhase, Site, TariffCategory, type AgentQuestion, type AnswerValue, type ApplianceItem, type QuickBillInput } from "@/contracts";
import { itemFromCategory } from "@/engine/appliances";
import type { AuditState } from "./state";

export const CITIES: Record<string, { lat: number; lng: number; ur: string }> = {
  Islamabad: { lat: 33.6844, lng: 73.0479, ur: "اسلام آباد" },
  Rawalpindi: { lat: 33.5651, lng: 73.0169, ur: "راولپنڈی" },
  Lahore: { lat: 31.5204, lng: 74.3587, ur: "لاہور" },
  Karachi: { lat: 24.8607, lng: 67.0011, ur: "کراچی" },
  Faisalabad: { lat: 31.4504, lng: 73.135, ur: "فیصل آباد" },
  Multan: { lat: 30.1575, lng: 71.5249, ur: "ملتان" },
  Peshawar: { lat: 34.0151, lng: 71.5249, ur: "پشاور" },
  Quetta: { lat: 30.1798, lng: 66.975, ur: "کوئٹہ" },
  Hyderabad: { lat: 25.396, lng: 68.3578, ur: "حیدرآباد" },
  Gujranwala: { lat: 32.1877, lng: 74.1945, ur: "گوجرانوالہ" },
  Sialkot: { lat: 32.4945, lng: 74.5229, ur: "سیالکوٹ" },
  Bahawalpur: { lat: 29.3956, lng: 71.6836, ur: "بہاولپور" },
};

/** Questions that must be answered before scenarios can run. Deterministic ids so answers map back. */
export function missingFactQuestions(s: AuditState): AgentQuestion[] {
  const q: AgentQuestion[] = [];
  if (!s.site.location) {
    q.push({
      id: "q_city",
      field: "site.city",
      prompt: { en: "Which city is the house in? (or allow location access)", ur: "گھر کس شہر میں ہے؟" },
      kind: "choice",
      options: Object.entries(CITIES).map(([en, v]) => ({ value: en, label: { en, ur: v.ur } })),
    });
  }
  const hasUsage = !!s.bill || s.appliances.length > 0;
  if (!hasUsage) {
    q.push({
      id: "q_units",
      field: "bill.currentUnits",
      prompt: { en: "How many units (kWh) was your last electricity bill? Or upload a bill photo.", ur: "پچھلے بل میں کتنے یونٹ تھے؟ یا بل کی تصویر لگائیں۔" },
      kind: "number",
      unit: "kWh",
    });
  }
  if (s.bill && s.bill.phase === "unknown" && !s.confirmed.includes("bill.phase")) {
    q.push({
      id: "q_phase",
      field: "bill.phase",
      prompt: { en: "Is your meter single-phase or 3-phase? (3-phase meters have 3 incoming wires/3 breakers)", ur: "آپ کا میٹر سنگل فیز ہے یا تھری فیز؟" },
      kind: "choice",
      options: [
        { value: "single", label: { en: "Single-phase", ur: "سنگل فیز" } },
        { value: "three", label: { en: "3-phase", ur: "تھری فیز" } },
      ],
    });
  }
  if (s.bill && !(s.bill.sanctionedLoadKw > 0)) {
    q.push({
      id: "q_sanctioned",
      field: "bill.sanctionedLoadKw",
      prompt: { en: "What is the sanctioned load on your bill (kW)?", ur: "بل پر منظور شدہ لوڈ کتنا لکھا ہے (کلوواٹ)؟" },
      kind: "number",
      unit: "kW",
      suggested: 5,
    });
  }
  if (s.site.loadSheddingHoursPerDay === undefined) {
    q.push({
      id: "q_loadshedding",
      field: "site.loadSheddingHoursPerDay",
      prompt: { en: "About how many hours of load-shedding do you get per day in summer?", ur: "گرمیوں میں روزانہ تقریباً کتنے گھنٹے لوڈشیڈنگ ہوتی ہے؟" },
      kind: "number",
      unit: "h/day",
      suggested: 0,
    });
  }
  return q;
}

const num = (v: AnswerValue): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[^\d.]/g, "")) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

/**
 * Apply one answer/fact to state by dotted field path. Returns an error string if the value is invalid.
 * Supported: site.city, site.location ("lat,lng"), site.loadSheddingHoursPerDay, site.usableRoofAreaM2,
 * site.structureHeightM, site.panelTiltDeg, site.generator.owned, site.budgetPkr, bill.<phase|sanctionedLoadKw|tariffCategory|currentUnits|existingNetMetering>,
 * appliances.<category> (quantity), notes.
 */
export function applyFact(s: AuditState, field: string, value: AnswerValue): string | null {
  const [root, key, sub] = field.split(".");
  if (root === "site") {
    if (key === "city") {
      const name = String(value).trim();
      const city = Object.keys(CITIES).find((c) => c.toLowerCase() === name.toLowerCase());
      if (!city) return `unknown city "${name}" — choose one of ${Object.keys(CITIES).join(", ")}`;
      s.site.city = city;
      s.site.location = { lat: CITIES[city].lat, lng: CITIES[city].lng };
    } else if (key === "location") {
      const [lat, lng] = String(value).split(",").map(Number);
      if (!(lat >= 23 && lat <= 37.5 && lng >= 60 && lng <= 78)) return "location must be \"lat,lng\" inside Pakistan";
      s.site.location = { lat, lng };
    } else if (key === "generator" && sub === "owned") {
      const owned = value === true || String(value).toLowerCase() === "true" || String(value).toLowerCase() === "yes";
      s.site.generator = owned
        ? { kva: 5, fuel: "petrol", litresPerHour: 1.5, fuelPricePkrPerLitre: 265, maintenancePkrPerYear: 15000, owned: true, ...(s.site.generator ?? {}) }
        : undefined;
    } else if (key === "budgetPkr") {
      const n = num(value);
      if (n === undefined || n < 0 || n > 100_000_000) return "budgetPkr must be a rupee amount between 0 and 100,000,000";
      s.site.budgetPkr = Math.round(n);
    } else if (key === "loadSheddingHoursPerDay" || key === "usableRoofAreaM2" || key === "structureHeightM" || key === "panelTiltDeg") {
      const n = num(value);
      const limits: Record<string, [number, number]> = { loadSheddingHoursPerDay: [0, 20], usableRoofAreaM2: [5, 2000], structureHeightM: [0, 5], panelTiltDeg: [0, 60] };
      const [lo, hi] = limits[key];
      if (n === undefined || n < lo || n > hi) return `${key} must be a number between ${lo} and ${hi}`;
      (s.site as Record<string, unknown>)[key] = n;
    } else return `unsupported field ${field}`;
  } else if (root === "bill") {
    if (!s.bill) {
      if (key !== "currentUnits") return "no bill yet — set bill.currentUnits first or read the bill photo";
      const n = num(value);
      if (n === undefined || n <= 0 || n > 20000) return "currentUnits must be a positive number";
      s.bill = {
        disco: s.site.disco ?? "IESCO",
        billingMonth: "2026-11",
        tariffCategory: "unknown",
        phase: "unknown",
        sanctionedLoadKw: 0,
        currentUnits: n,
        history: [],
        existingNetMetering: false,
      };
      // Phase / sanctioned load the user typed before units existed land now.
      if (s.billInput?.phase && s.billInput.phase !== "unknown") s.bill.phase = s.billInput.phase;
      if (s.billInput?.sanctionedLoadKw) s.bill.sanctionedLoadKw = s.billInput.sanctionedLoadKw;
    } else if (key === "phase") {
      const p = normalisePhase(value);
      if (!p) return "phase must be single|three|unknown";
      s.bill.phase = p;
    } else if (key === "tariffCategory") {
      const t = TariffCategory.safeParse(String(value));
      if (!t.success) return `tariffCategory must be one of ${TariffCategory.options.join("|")}`;
      s.bill.tariffCategory = t.data;
    } else if (key === "sanctionedLoadKw" || key === "currentUnits") {
      const n = num(value);
      if (n === undefined || n <= 0 || n > (key === "sanctionedLoadKw" ? 500 : 20000)) return `${key} must be a positive number`;
      s.bill[key] = n;
    } else if (key === "existingNetMetering") {
      s.bill.existingNetMetering = value === true || String(value).toLowerCase() === "true";
    } else return `unsupported field ${field}`;
  } else if (root === "appliances") {
    const c = ApplianceCategory.safeParse(key);
    if (!c.success) return `unknown appliance category ${key}`;
    const n = num(value);
    if (n === undefined || n < 0 || n > 50) return "appliance quantity must be 0–50";
    setApplianceQuantity(s, c.data, Math.round(n));
  } else if (root === "notes") {
    s.notes = [s.notes, String(value).slice(0, 2000)].filter(Boolean).join("\n");
  } else return `unsupported field ${field}`;
  if (!s.confirmed.includes(field)) s.confirmed.push(field);
  s.dirty = true;
  return null;
}

/** "3", "3-phase", "Three Phase", "three_phase", "3ph" → three; "1", "single-phase", "1ph" → single. */
export function normalisePhase(value: AnswerValue): MeterPhase | null {
  const v = String(value).trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (["3", "three", "3phase", "threephase", "3ph", "triple", "triplephase"].includes(v)) return "three";
  if (["1", "single", "1phase", "singlephase", "1ph", "one", "onephase"].includes(v)) return "single";
  if (["unknown", "notsure", "dontknow", "idk"].includes(v)) return "unknown";
  return null;
}

/** Apply set_facts in a safe order: bill.currentUnits first (it creates the bill other bill.* fields need). */
export function orderFacts<T extends { field: string }>(facts: T[]): T[] {
  const rank = (f: string) => (f === "bill.currentUnits" ? 0 : f.startsWith("bill.") ? 2 : 1);
  return facts.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f.field) - rank(b.f.field) || a.i - b.i).map((x) => x.f);
}

/**
 * Apply typed bill basics (units, phase, sanctioned load) as user-confirmed facts. Without units and
 * without a bill, phase / load wait in s.billInput until a bill exists. Returns rejected entries.
 */
export function applyQuickBill(s: AuditState, q: QuickBillInput | undefined): string[] {
  if (!q) return [];
  s.billInput = { ...s.billInput, ...q };
  const facts: { field: string; value: AnswerValue }[] = [];
  if (q.currentUnits !== undefined) facts.push({ field: "bill.currentUnits", value: q.currentUnits });
  if (q.phase !== undefined && q.phase !== "unknown") facts.push({ field: "bill.phase", value: q.phase });
  if (q.sanctionedLoadKw !== undefined) facts.push({ field: "bill.sanctionedLoadKw", value: q.sanctionedLoadKw });
  const errors: string[] = [];
  for (const f of facts) {
    if (!s.bill && f.field !== "bill.currentUnits") continue; // held in billInput
    const e = applyFact(s, f.field, f.value);
    if (e) errors.push(`${f.field}: ${e}`);
  }
  return errors;
}

export function setApplianceQuantity(s: AuditState, category: ApplianceCategory, quantity: number, overrides: Partial<ApplianceItem> = {}) {
  const existing = s.appliances.find((a) => a.category === category);
  if (quantity === 0) {
    s.appliances = s.appliances.filter((a) => a.category !== category);
  } else if (existing) {
    existing.quantity = quantity;
    existing.confirmedByUser = true;
    existing.estimated = false;
    if (existing.label === "Estimated from bill") existing.label = undefined;
    Object.assign(existing, overrides);
  } else {
    s.appliances.push({ ...itemFromCategory(category, quantity, `u-${category}`), confirmedByUser: true, ...overrides });
  }
}

/** Fill a full Site from partial state (defaults for anything unset). Throws if no location. */
export function completeSite(s: AuditState): Site {
  if (!s.site.location) throw new Error("site location unknown");
  return Site.parse({ ...s.site, loadSheddingHoursPerDay: s.site.loadSheddingHoursPerDay ?? 0 });
}
