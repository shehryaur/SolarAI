/**
 * Built-in demo households so the stage demo works with no camera, no GPS and no network.
 * Numbers are realistic but invented — the UI must label demo runs as "Demo household".
 */
import type { ApplianceItem, Bill, Obstacle, Quote, Site, SolarResource } from "@/contracts";
import { itemFromCategory } from "@/engine/appliances";

export interface DemoProfile {
  id: string;
  title: { en: string; ur: string };
  bill: Bill;
  appliances: ApplianceItem[];
  site: Site;
  obstacles: Obstacle[];
  quote: Quote;
  /** Offline solar climatology so the demo never waits on NASA/Open-Meteo. */
  solar: SolarResource;
  notes: string;
}

const ISB = { lat: 33.6844, lng: 73.0479 };
const LHR = { lat: 31.5204, lng: 74.3587 };

// Horizontal GHI climatology (kWh/m²/day), rounded long-term means.
const ISB_PSH = [3.0, 3.9, 4.9, 6.0, 6.9, 7.2, 6.3, 5.8, 5.4, 4.6, 3.5, 2.8];
const LHR_PSH = [3.2, 4.1, 5.1, 6.2, 6.9, 6.9, 6.0, 5.7, 5.5, 4.8, 3.7, 3.0];

const months = (year: number, units: number[]) =>
  units.map((u, i) => ({ month: `${i === 0 ? year : year + 1}-${String(((i + 11) % 12) + 1).padStart(2, "0")}`, units: u }));

function solar(loc: { lat: number; lng: number }, psh: number[]): SolarResource {
  return {
    location: loc,
    monthlyPeakSunHours: psh,
    plane: "horizontal",
    annualAvgPeakSunHours: Math.round((psh.reduce((s, v) => s + v, 0) / 12) * 100) / 100,
    source: "fallback_table",
    provenance: "table",
    fetchedAt: "2026-12-01T00:00:00.000Z",
  };
}

function waterTank(): Obstacle {
  return {
    id: "obs-tank",
    label: "Water tank (south-west)",
    azimuthDeg: 215,
    widthDeg: 25,
    distanceM: 3.2,
    heightM: 1.9,
    heightRangeM: [1.6, 2.3],
    measurement: { method: "dual_angle", eyeHeightM: 1.5, angleToBaseDeg: 25.1, angleToTopDeg: 7.1 },
  };
}
function parapet(): Obstacle {
  return {
    id: "obs-parapet",
    label: "South parapet wall",
    azimuthDeg: 180,
    widthDeg: 120,
    distanceM: 1.5,
    heightM: 1.0,
    heightRangeM: [0.9, 1.1],
    measurement: { method: "manual", heightM: 1.0, distanceM: 1.5 },
  };
}

/** Sample installer quote: 10 kW on-grid, no DC SPD, 4 mm² DC cable, no earthing line. */
const TRAP_QUOTE_TEXT = `Solar Quotation — 10kW On-Grid Net Metering Package
18 x 585W Jinko Tiger Neo N-type @ Rs 41/W
10kW Solis On-Grid Inverter 3-phase — Rs 215,000
L2 Iron Structure — Rs 55,000
DC Cable 4mm (60m) — Rs 12,600
AC Breaker 32A — Rs 2,500
Installation & Wiring — Rs 60,000
Net metering file + green meter — Rs 75,000
TOTAL: Rs 851,000 (5 years warranty)`;

function trapQuote(): Quote {
  return {
    source: "installer_quote",
    rawText: TRAP_QUOTE_TEXT,
    totalPkr: 851000,
    items: [
      { kind: "panel", brand: "Jinko", model: "Tiger Neo N-type", quantity: 18, unitPricePkr: 41 * 585, spec: { watts: 585, grade: "N-type" } },
      { kind: "inverter", brand: "Solis", quantity: 1, totalPricePkr: 215000, spec: { kw: 10 }, rawText: "10kW Solis On-Grid Inverter 3-phase" },
      { kind: "structure", quantity: 1, totalPricePkr: 55000, spec: {}, rawText: "L2 Iron Structure" },
      { kind: "dc_cable", quantity: 60, totalPricePkr: 12600, spec: { cableMm2: 4 } },
      { kind: "ac_breaker", quantity: 1, totalPricePkr: 2500, spec: { ratingA: 32 } },
      { kind: "installation", quantity: 1, totalPricePkr: 60000, spec: {} },
      { kind: "net_billing_fee", quantity: 1, totalPricePkr: 75000, spec: {} },
    ],
  };
}

function islamabadHome(): DemoProfile {
  // Single-phase 4 kW connection — the installer's 10 kW on-grid quote is illegal here (the trap).
  const history = months(2025, [240, 230, 205, 230, 380, 620, 780, 760, 720, 560, 340, 235]); // Dec-25 … Nov-26
  const bill: Bill = {
    disco: "IESCO",
    referenceLast4: "4821",
    billingMonth: "2026-11",
    tariffCategory: "residential_unprotected",
    tariffCode: "A-1a(01)",
    phase: "single",
    sanctionedLoadKw: 4,
    readingDays: 30,
    currentUnits: 235,
    amountPayablePkr: 9850,
    history: history.slice(0, 11),
    existingNetMetering: false,
  };
  const appliances: ApplianceItem[] = [
    itemFromCategory("ceiling_fan_old", 4, "a-fans", { label: "Old copper ceiling fans" }),
    itemFromCategory("ac_1_5ton_inverter", 2, "a-ac", { label: "1.5-ton inverter ACs" }),
    itemFromCategory("refrigerator_old", 1, "a-fridge"),
    itemFromCategory("water_pump_1hp", 1, "a-pump"),
    itemFromCategory("led_bulb", 10, "a-led"),
    itemFromCategory("led_tv", 1, "a-tv"),
    itemFromCategory("iron", 1, "a-iron"),
    itemFromCategory("washing_machine", 1, "a-wm"),
  ];
  const site: Site = {
    location: ISB,
    city: "Islamabad",
    disco: "IESCO",
    roofType: "rcc_flat",
    usableRoofAreaM2: 60,
    panelAzimuthDeg: 180,
    panelTiltDeg: 25,
    structureHeightM: 1.2,
    loadSheddingHoursPerDay: 6,
    generator: { kva: 5, fuel: "petrol", litresPerHour: 1.0, fuelPricePkrPerLitre: 265, maintenancePkrPerYear: 18000, owned: true },
  };
  return {
    id: "islamabad_home",
    title: { en: "Demo household — Islamabad (IESCO, single-phase 4 kW)", ur: "ڈیمو گھر — اسلام آباد (آئیسکو، سنگل فیز 4 کلوواٹ)" },
    bill,
    appliances,
    site,
    obstacles: [waterTank(), parapet()],
    quote: trapQuote(),
    solar: solar(ISB, ISB_PSH),
    notes: "Installer quoted a 10 kW on-grid net-metering package. About 6 hours of load-shedding a day in summer; we run a petrol generator.",
  };
}

function lahore3Phase(): DemoProfile {
  const history = months(2025, [310, 290, 280, 360, 620, 980, 1150, 1120, 1040, 830, 520, 330]);
  const bill: Bill = {
    disco: "LESCO",
    referenceLast4: "1907",
    billingMonth: "2026-11",
    tariffCategory: "residential_tou",
    tariffCode: "A-1b(03)",
    phase: "three",
    sanctionedLoadKw: 10,
    readingDays: 31,
    currentUnits: 330,
    peakUnits: 66,
    offPeakUnits: 264,
    amountPayablePkr: 17400,
    history: history.slice(0, 11),
    existingNetMetering: false,
  };
  const appliances: ApplianceItem[] = [
    itemFromCategory("ceiling_fan_old", 6, "b-fans"),
    itemFromCategory("ac_1_5ton_inverter", 3, "b-ac"),
    itemFromCategory("refrigerator_inverter", 1, "b-fridge"),
    itemFromCategory("deep_freezer", 1, "b-freezer"),
    itemFromCategory("water_pump_1hp", 1, "b-pump"),
    itemFromCategory("led_bulb", 16, "b-led"),
    itemFromCategory("led_tv", 2, "b-tv"),
    itemFromCategory("computer_laptop", 2, "b-laptop"),
    itemFromCategory("iron", 1, "b-iron"),
    itemFromCategory("washing_machine", 1, "b-wm"),
  ];
  const site: Site = {
    location: LHR,
    city: "Lahore",
    disco: "LESCO",
    roofType: "rcc_flat",
    usableRoofAreaM2: 90,
    panelAzimuthDeg: 180,
    panelTiltDeg: 22,
    structureHeightM: 1.5,
    loadSheddingHoursPerDay: 2,
  };
  return {
    id: "lahore_3phase",
    title: { en: "Demo household — Lahore (LESCO, 3-phase 10 kW)", ur: "ڈیمو گھر — لاہور (لیسکو، تھری فیز 10 کلوواٹ)" },
    bill,
    appliances,
    site,
    obstacles: [parapet()],
    quote: trapQuote(),
    solar: solar(LHR, LHR_PSH),
    notes: "Three-phase connection, 10 kW sanctioned. Installer quoted 10 kW on-grid.",
  };
}

export const DEMO_PROFILES = ["islamabad_home", "lahore_3phase"] as const;

/** Any truthy unknown id falls back to the Islamabad household. */
export function getDemoProfile(id: string | undefined): DemoProfile | undefined {
  if (!id) return undefined;
  return id === "lahore_3phase" ? lahore3Phase() : islamabadHome();
}
