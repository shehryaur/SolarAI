"use client";

import Image from "next/image";
import { useCallback, useRef, useState } from "react";
import {
  Camera,
  FileSpreadsheet,
  KeyRound,
  Languages,
  Play,
  ShieldCheck,
  Sparkles,
  Sun,
  Zap,
  AlertCircle,
} from "lucide-react";
import {
  AgentEvent,
  type AgentQuestion,
  type AiProvider,
  type AnswerValue,
  type AuditInput,
  type AuditReport,
  type FrameMeasurement,
  type FuelType,
  type GeoPoint,
  type Language,
  type Obstacle,
  type RoofType,
} from "@/contracts";
import { ByokSettingsModal } from "./ByokSettingsModal";
import { RoofAndWelderPanel } from "./RoofAndWelderPanel";
import { QuoteAuditorPanel } from "./QuoteAuditorPanel";
import { AgentTracePanel } from "./AgentTracePanel";
import { ReportView } from "./ReportView";
import { compressImageFile, type ClientImageAttachment } from "./imageUtils";

type StepTab = "bill" | "roof" | "quote" | "report";

const DEFAULT_DEMO_OBSTACLES: Obstacle[] = [
  {
    id: "demo-parapet",
    label: "South RCC Parapet Wall",
    azimuthDeg: 185,
    widthDeg: 70,
    distanceM: 3.2,
    heightM: 1.35,
    heightRangeM: [1.15, 1.6],
    measurement: { method: "dual_angle", eyeHeightM: 1.55, angleToBaseDeg: 25, angleToTopDeg: -4 },
  },
  {
    id: "demo-neighbour",
    label: "Neighbour 2nd-floor stair tower (SW)",
    azimuthDeg: 225,
    widthDeg: 35,
    distanceM: 7.5,
    heightM: 4.8,
    heightRangeM: [4.1, 5.6],
    measurement: { method: "dual_angle", eyeHeightM: 1.55, angleToBaseDeg: 12, angleToTopDeg: 23 },
  },
];

const DEMO_QUOTE_TEXT = `10x Longi 585W N-Type Bifacial Panels - Rs 245,000
1x 6kW Hybrid Inverter (IP65) - Rs 215,000
Elevated L2 GI Stand + Labour - Rs 95,000
DC Cable 4mm 40m - Rs 14,000
Total: Rs 569,000`;

export function SolarAuditApp() {
  const [lang, setLang] = useState<Language>("en");
  const [activeTab, setActiveTab] = useState<StepTab>("bill");
  const [byokOpen, setByokOpen] = useState(false);
  const [provider, setProvider] = useState<AiProvider>("gemini");
  const [apiKey, setApiKey] = useState("");

  // Step 1: Bill & Appliances
  const [demoProfile, setDemoProfile] = useState<string | undefined>(undefined);
  const [billImages, setBillImages] = useState<ClientImageAttachment[]>([]);
  const [applianceImages, setApplianceImages] = useState<ClientImageAttachment[]>([]);
  const [loadSheddingHours, setLoadSheddingHours] = useState<number | undefined>(undefined);
  const [hasGenerator, setHasGenerator] = useState(false);
  const [genKva, setGenKva] = useState(5);
  const [genFuel, setGenFuel] = useState<FuelType>("petrol");
  const [genOwned, setGenOwned] = useState(true);
  const [notes, setNotes] = useState<string>("");

  // Step 2: Roof, GPS, Obstacles & Welder
  const [location, setLocation] = useState<GeoPoint | undefined>(undefined);
  const [city, setCity] = useState<string | undefined>(undefined);
  const [roofType, setRoofType] = useState<RoofType>("rcc_flat");
  const [panelTiltDeg, setPanelTiltDeg] = useState(25);
  const [panelAzimuthDeg, setPanelAzimuthDeg] = useState(180);
  const [structureHeightM, setStructureHeightM] = useState(0.6);
  const [obstacles, setObstacles] = useState<Obstacle[]>([]);
  const [frame, setFrame] = useState<FrameMeasurement | undefined>(undefined);

  // Step 3: Quote & Marketplace
  const [quoteText, setQuoteText] = useState("");
  const [quoteImages, setQuoteImages] = useState<ClientImageAttachment[]>([]);

  // Step 4: Live Agent Stream & Report
  const [running, setRunning] = useState(false);
  const [auditId, setAuditId] = useState<string | null>(null);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [awaitingQuestions, setAwaitingQuestions] = useState<AgentQuestion[]>([]);
  const [report, setReport] = useState<AuditReport | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  function loadDemoPreset(profileId: "islamabad_home" | "lahore_3phase" = "islamabad_home") {
    setDemoProfile(profileId);
    if (profileId === "lahore_3phase") {
      setCity("Lahore");
      setLocation({ lat: 31.5204, lng: 74.3587 });
      setRoofType("rcc_flat");
      setPanelTiltDeg(22);
      setPanelAzimuthDeg(180);
      setStructureHeightM(1.5);
      setLoadSheddingHours(2);
      setHasGenerator(false);
      setObstacles([DEFAULT_DEMO_OBSTACLES[0]]);
      setQuoteText(DEMO_QUOTE_TEXT);
      setNotes(
        "Lahore LESCO 3-phase 10 kW connection: 6 old copper ceiling fans, 3x 1.5-ton inverter ACs, 2 hrs/day load shedding.",
      );
    } else {
      setCity("Islamabad");
      setLocation({ lat: 33.6844, lng: 73.0479 });
      setRoofType("rcc_flat");
      setPanelTiltDeg(25);
      setPanelAzimuthDeg(180);
      setStructureHeightM(1.2);
      setLoadSheddingHours(6);
      setHasGenerator(true);
      setGenKva(5);
      setGenFuel("petrol");
      setGenOwned(true);
      setObstacles(DEFAULT_DEMO_OBSTACLES);
      setQuoteText(DEMO_QUOTE_TEXT);
      setNotes(
        "Islamabad IESCO single-phase 4 kW household: 4 old copper ceiling fans, 2x 1.5-ton inverter ACs, 1HP water pump, 6 hrs/day summer load shedding, installer quoted 10 kW on-grid.",
      );
    }
    setStreamError(null);
  }

  async function handleFileUploads(
    files: FileList | null,
    target: "bill" | "appliance",
    current: ClientImageAttachment[],
    setter: (next: ClientImageAttachment[]) => void,
    max: number,
  ) {
    if (!files) return;
    const added: ClientImageAttachment[] = [];
    for (const file of Array.from(files).slice(0, max - current.length)) {
      added.push(
        await compressImageFile(
          file,
          target === "bill" ? "DISCO Electricity Bill" : "Home Appliance",
        ),
      );
    }
    setter([...current, ...added].slice(0, max));
    if (added.length > 0) setDemoProfile(undefined);
  }

  const consumeNdjsonStream = useCallback(async (res: Response) => {
    if (!res.ok || !res.body) {
      const jsonErr = await res.json().catch(() => null) as { error?: string } | null;
      const msg = jsonErr?.error ?? (`Server returned HTTP ${res.status}`);
      if (res.status >= 400 && res.status < 500) {
        setAwaitingQuestions([]);
      }
      throw new Error(msg);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let sawDone = false;
    let sawError = false;

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const parsed = AgentEvent.safeParse(JSON.parse(trimmed));
        if (!parsed.success) return;
        const ev = parsed.data;
        setEvents((prev) => [...prev, ev]);
        if (ev.type === "started") {
          setAuditId(ev.auditId);
        } else if (ev.type === "question") {
          setAwaitingQuestions(ev.questions);
        } else if (ev.type === "report") {
          setReport(ev.report);
          setAwaitingQuestions([]);
        } else if (ev.type === "error") {
          sawError = true;
          setStreamError(ev.message);
        } else if (ev.type === "done") {
          sawDone = true;
          if (ev.status !== "awaiting_user") {
            setAwaitingQuestions([]);
          }
          if (ev.status === "failed" && !sawError) {
            setStreamError("The agent could not complete the audit. Check your inputs or API key and try again.");
          }
        }
      } catch {
        // Ignore malformed NDJSON fragment
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) handleLine(line);
    }
    if (buffer.trim()) handleLine(buffer);

    if (!sawDone && !sawError) {
      setStreamError("Stream ended before the agent finished. Please try running the audit again.");
    }
  }, []);

  async function runAudit() {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    setRunning(true);
    setEvents([]);
    setAwaitingQuestions([]);
    setReport(null);
    setStreamError(null);
    setActiveTab("report");

    const payloadInput: AuditInput = {
      language: lang,
      billImages: billImages.map(({ mimeType, base64, label }) => ({ mimeType, base64, label })),
      applianceImages: applianceImages.map(({ mimeType, base64, label }) => ({
        mimeType,
        base64,
        label,
      })),
      quoteImages: quoteImages.map(({ mimeType, base64, label }) => ({
        mimeType,
        base64,
        label,
      })),
      quoteText: quoteText.trim() || undefined,
      site: {
        location,
        city,
        roofType,
        panelTiltDeg,
        panelAzimuthDeg,
        structureHeightM,
        loadSheddingHoursPerDay: loadSheddingHours,
        generator: hasGenerator
          ? {
              kva: genKva,
              fuel: genFuel,
              litresPerHour: Math.max(0.8, Math.round(genKva * 0.35 * 10) / 10),
              fuelPricePkrPerLitre: genFuel === "diesel" ? 265 : 255,
              maintenancePkrPerYear: 15000,
              owned: genOwned,
              purchasePkr: genOwned ? undefined : 240000,
            }
          : undefined,
      },
      obstacles,
      frame,
      notes: notes.trim() || undefined,
      demoProfile,
    };

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "x-ai-provider": provider,
      };
      if (apiKey.trim()) headers["x-ai-key"] = apiKey.trim();

      const res = await fetch("/api/agent", {
        method: "POST",
        headers,
        body: JSON.stringify({ input: payloadInput }),
        signal: ac.signal,
      });
      await consumeNdjsonStream(res);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setStreamError(err instanceof Error ? err.message : "Failed to run agent stream");
      }
    } finally {
      setRunning(false);
    }
  }

  async function resumeAudit(answers: Record<string, AnswerValue>) {
    if (!auditId) return;
    setRunning(true);
    setStreamError(null);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "x-ai-provider": provider,
      };
      if (apiKey.trim()) headers["x-ai-key"] = apiKey.trim();

      const res = await fetch("/api/agent", {
        method: "POST",
        headers,
        body: JSON.stringify({ auditId, answers }),
      });
      await consumeNdjsonStream(res);
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : "Failed to resume agent");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAF8F4]">
      {/* Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-[#E5E1D8] bg-[#FAF8F4]/95 backdrop-blur-sm no-print">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-600 text-white shadow-xs">
              <Sun className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-extrabold tracking-tight text-[#0F1E1A]">
                  Solar AI
                </h1>
                <span className="font-urdu text-sm font-bold text-amber-800">سولر اے آئی</span>
                <span className="hidden rounded-full bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-900 sm:inline-block">
                  NEPRA 2026 · Rs 8.13/kWh
                </span>
              </div>
              <p className="text-[11px] text-zinc-500">
                Pakistan Rooftop Solar, Sensor Shading, Appliance ROI &amp; Quote Auditor
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => loadDemoPreset("islamabad_home")}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                demoProfile === "islamabad_home"
                  ? "border-emerald-600 bg-emerald-50 text-emerald-900"
                  : "border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-600" />
              Demo: Islamabad (1-Ph)
            </button>
            <button
              type="button"
              onClick={() => loadDemoPreset("lahore_3phase")}
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-bold transition ${
                demoProfile === "lahore_3phase"
                  ? "border-emerald-600 bg-emerald-50 text-emerald-900"
                  : "border-[#E5E1D8] bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              Lahore (3-Ph)
            </button>

            <button
              type="button"
              onClick={() => setLang((l) => (l === "en" ? "ur" : "en"))}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E1D8] bg-white px-3 py-1.5 text-xs font-bold text-[#0F1E1A] hover:bg-zinc-50"
            >
              <Languages className="h-3.5 w-3.5" />
              {lang === "en" ? "اردو" : "English"}
            </button>

            <button
              type="button"
              onClick={() => setByokOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E1D8] bg-white px-3 py-1.5 text-xs font-bold text-[#0F1E1A] hover:bg-zinc-50"
            >
              <KeyRound className="h-3.5 w-3.5 text-amber-600" />
              <span className="uppercase">{provider}</span>
              {apiKey && <span className="h-2 w-2 rounded-full bg-emerald-500" />}
            </button>

            <button
              type="button"
              onClick={runAudit}
              disabled={running}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F1E1A] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-zinc-800 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
              {running ? "Auditing..." : "Run Solar AI Audit"}
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 pb-2">
          {(
            [
              { id: "bill", label: "1. Bill & Appliances", icon: FileSpreadsheet },
              { id: "roof", label: "2. Roof, SunCalc & Welder", icon: Sun },
              { id: "quote", label: "3. Quotes, OLX & FB", icon: ShieldCheck },
              { id: "report", label: "4. Agent Trace & Job Sheet", icon: Zap },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                  active
                    ? "bg-[#0F1E1A] text-white"
                    : "bg-white/70 text-zinc-700 hover:bg-white"
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? "text-amber-400" : "text-amber-600"}`} />
                {t.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-5">
        <div className="grid gap-5 xl:grid-cols-[1.1fr_0.9fr]">
          {/* Left Column: Active Wizard Step */}
          <div className="space-y-4 no-print">
            {activeTab === "bill" && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-[#E5E1D8] bg-white p-4 shadow-xs">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-[#0F1E1A]">
                    <Camera className="h-4 w-4 text-amber-600" />
                    {lang === "ur"
                      ? "بجلی کا بل اور گھریلو آلات کی تصاویر"
                      : "DISCO Electricity Bill & Old Appliance Photos"}
                  </h2>
                  <p className="mt-1 text-xs text-zinc-500">
                    Snap your IESCO / LESCO / MEPCO / KE bill (12-month history) and old ceiling fans
                    or ACs. Photos are downscaled on-device and never stored on disk.
                  </p>

                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {/* Bill upload */}
                    <div className="rounded-xl border border-dashed border-[#D5D0C5] bg-[#FAF8F4] p-3">
                      <div className="text-xs font-bold text-[#0F1E1A]">
                        DISCO Bill Photos ({billImages.length}/3)
                      </div>
                      <label className="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-[#0F1E1A] border border-[#E5E1D8] hover:bg-zinc-50">
                        <Camera className="h-3.5 w-3.5 text-amber-600" />
                        Add Bill Photo
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          className="hidden"
                          onChange={(e) =>
                            handleFileUploads(
                              e.target.files,
                              "bill",
                              billImages,
                              setBillImages,
                              3,
                            )
                          }
                        />
                      </label>
                      {billImages.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {billImages.map((img) => (
                            <div key={img.id} className="relative">
                              <Image
                                src={img.previewUrl}
                                alt="Bill"
                                width={56}
                                height={56}
                                unoptimized
                                className="h-14 w-14 rounded-lg object-cover border border-[#E5E1D8]"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setBillImages((b) => b.filter((x) => x.id !== img.id))
                                }
                                className="absolute -right-1 -top-1 rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white"
                              >
                                ×
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Appliance upload */}
                    <div className="rounded-xl border border-dashed border-[#D5D0C5] bg-[#FAF8F4] p-3">
                      <div className="text-xs font-bold text-[#0F1E1A]">
                        Old Appliances / Nameplates ({applianceImages.length}/12)
                      </div>
                      <label className="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-[#0F1E1A] border border-[#E5E1D8] hover:bg-zinc-50">
                        <Camera className="h-3.5 w-3.5 text-emerald-600" />
                        Snap Fan / AC / Fridge
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          className="hidden"
                          onChange={(e) =>
                            handleFileUploads(
                              e.target.files,
                              "appliance",
                              applianceImages,
                              setApplianceImages,
                              12,
                            )
                          }
                        />
                      </label>
                      {applianceImages.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {applianceImages.map((img) => (
                            <div key={img.id} className="relative">
                              <Image
                                src={img.previewUrl}
                                alt="Appliance"
                                width={56}
                                height={56}
                                unoptimized
                                className="h-14 w-14 rounded-lg object-cover border border-[#E5E1D8]"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setApplianceImages((a) => a.filter((x) => x.id !== img.id))
                                }
                                className="absolute -right-1 -top-1 rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white"
                              >
                                ×
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Household load, outages & generator */}
                <div className="rounded-2xl border border-[#E5E1D8] bg-white p-4 shadow-xs space-y-4">
                  <div>
                    <div className="flex items-center justify-between text-xs font-bold text-[#0F1E1A]">
                      <span>Load-Shedding Hours per Day (لوڈ شیڈنگ)</span>
                      <span className="flex items-center gap-2 font-mono text-amber-700">
                        {loadSheddingHours === undefined
                          ? "Not set (agent will ask)"
                          : `${loadSheddingHours} hrs/day`}
                        {loadSheddingHours !== undefined && (
                          <button
                            type="button"
                            onClick={() => setLoadSheddingHours(undefined)}
                            className="rounded border border-[#E5E1D8] px-1.5 py-0.5 text-[10px] font-sans text-zinc-600 hover:bg-zinc-100"
                          >
                            Clear
                          </button>
                        )}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={16}
                      step={0.5}
                      value={loadSheddingHours ?? 0}
                      onChange={(e) => setLoadSheddingHours(Number(e.target.value))}
                      className="mt-2 w-full accent-amber-600"
                    />
                  </div>

                  <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3">
                    <label className="flex items-center gap-2 text-xs font-bold text-[#0F1E1A]">
                      <input
                        type="checkbox"
                        checked={hasGenerator}
                        onChange={(e) => setHasGenerator(e.target.checked)}
                        className="h-4 w-4 accent-amber-600"
                      />
                      Compare against Petrol/Gas/Diesel Generator
                    </label>
                    {hasGenerator && (
                      <div className="mt-3 grid gap-2 sm:grid-cols-3 text-xs">
                        <div>
                          <label className="font-semibold text-zinc-600">Size (kVA)</label>
                          <input
                            type="number"
                            min={1}
                            max={25}
                            step={0.5}
                            value={genKva}
                            onChange={(e) => setGenKva(Number(e.target.value) || 5)}
                            className="mt-1 w-full rounded-lg border border-[#E5E1D8] bg-white px-2.5 py-1.5 font-mono"
                          />
                        </div>
                        <div>
                          <label className="font-semibold text-zinc-600">Fuel</label>
                          <select
                            value={genFuel}
                            onChange={(e) => setGenFuel(e.target.value as FuelType)}
                            className="mt-1 w-full rounded-lg border border-[#E5E1D8] bg-white px-2.5 py-1.5"
                          >
                            <option value="petrol">Petrol</option>
                            <option value="diesel">Diesel</option>
                            <option value="gas">Gas</option>
                          </select>
                        </div>
                        <div>
                          <label className="font-semibold text-zinc-600">Ownership</label>
                          <select
                            value={genOwned ? "owned" : "buying"}
                            onChange={(e) => setGenOwned(e.target.value === "owned")}
                            className="mt-1 w-full rounded-lg border border-[#E5E1D8] bg-white px-2.5 py-1.5"
                          >
                            <option value="owned">Already Own</option>
                            <option value="buying">Considering Buying</option>
                          </select>
                        </div>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#0F1E1A]">
                      Appliances &amp; Context Notes (Optional)
                    </label>
                    <textarea
                      rows={3}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="e.g. 5 old ceiling fans, 2 inverter ACs, single-phase meter, daytime work from home..."
                      className="mt-1.5 w-full rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 text-xs focus:border-amber-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            {activeTab === "roof" && (
              <RoofAndWelderPanel
                location={location}
                city={city}
                roofType={roofType}
                panelTiltDeg={panelTiltDeg}
                panelAzimuthDeg={panelAzimuthDeg}
                structureHeightM={structureHeightM}
                obstacles={obstacles}
                frame={frame}
                lang={lang}
                onUpdateSite={(patch) => {
                  if (patch.location) setLocation(patch.location);
                  if (patch.city) setCity(patch.city);
                  if (patch.roofType) setRoofType(patch.roofType);
                  if (patch.panelTiltDeg !== undefined) setPanelTiltDeg(patch.panelTiltDeg);
                  if (patch.panelAzimuthDeg !== undefined)
                    setPanelAzimuthDeg(patch.panelAzimuthDeg);
                  if (patch.structureHeightM !== undefined)
                    setStructureHeightM(patch.structureHeightM);
                }}
                onObstaclesChange={setObstacles}
                onCaptureFrame={setFrame}
              />
            )}

            {activeTab === "quote" && (
              <QuoteAuditorPanel
                quoteText={quoteText}
                onQuoteTextChange={setQuoteText}
                quoteImages={quoteImages}
                onQuoteImagesChange={setQuoteImages}
                design={report?.design}
                provider={provider}
                apiKey={apiKey}
                lang={lang}
              />
            )}

            {activeTab === "report" && !report && (
              <div className="rounded-2xl border border-[#E5E1D8] bg-white p-8 text-center">
                <Sparkles className="mx-auto h-8 w-8 text-amber-500" />
                <h3 className="mt-2 text-sm font-bold text-[#0F1E1A]">
                  Ready to Run Full Solar &amp; NEPRA 2026 Audit
                </h3>
                <p className="mt-1 text-xs text-zinc-500">
                  Click <strong>&ldquo;Run Solar AI Audit&rdquo;</strong> above (or load the
                  Islamabad Demo first) to watch the agent verify every rule and generate your
                  printable Urdu/English Job Sheet.
                </p>
              </div>
            )}

            {activeTab === "report" && report && <ReportView report={report} lang={lang} />}
          </div>

          {/* Right Column: Always-visible Live Agent Execution Trace + Quick Report Summary */}
          <div className="space-y-4">
            <AgentTracePanel
              events={events}
              running={running}
              awaitingQuestions={awaitingQuestions}
              onSubmitAnswers={resumeAudit}
              lang={lang}
            />

            {streamError && (
              <div className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-900 no-print">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div>
                  <div className="font-bold">Agent Request Notice</div>
                  <p className="mt-0.5">{streamError}</p>
                </div>
              </div>
            )}

            {/* When on tabs 1-3, show report below trace if already computed */}
            {activeTab !== "report" && report && <ReportView report={report} lang={lang} />}
          </div>
        </div>
      </main>

      <ByokSettingsModal
        open={byokOpen}
        onClose={() => setByokOpen(false)}
        provider={provider}
        onProviderChange={setProvider}
        apiKey={apiKey}
        onApiKeyChange={setApiKey}
        lang={lang}
      />
    </div>
  );
}
