"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  FileText,
  KeyRound,
  LocateFixed,
  Minus,
  Plus,
  Refrigerator,
  RotateCcw,
  Ruler,
  X,
  Zap,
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
import { recommendedPanelTiltDeg } from "@/sensors/sunAlign";
import { ByokSettingsModal } from "./ByokSettingsModal";
import { RoofAndWelderPanel } from "./RoofAndWelderPanel";
import { QuoteAuditorPanel } from "./QuoteAuditorPanel";
import { AgentRun } from "./AgentRun";
import { ReportView } from "./ReportView";
import { compressImageFile, type ClientImageAttachment } from "./imageUtils";
import { BillArt, GeneratorArt, HouseArt, OutageArt, StreetArt, Wordmark, type ShadeLevel } from "./ui/Art";
import { ArcGauge, Dots, Progress, Sheet, Tile, t } from "./ui/kit";

const CITIES = [
  { name: "Islamabad", ur: "اسلام آباد", lat: 33.6844, lng: 73.0479 },
  { name: "Lahore", ur: "لاہور", lat: 31.5204, lng: 74.3587 },
  { name: "Karachi", ur: "کراچی", lat: 24.8607, lng: 67.0011 },
  { name: "Multan", ur: "ملتان", lat: 30.1575, lng: 71.5249 },
  { name: "Peshawar", ur: "پشاور", lat: 34.0151, lng: 71.5249 },
  { name: "Quetta", ur: "کوئٹہ", lat: 30.1798, lng: 66.975 },
];

const STEPS = ["welcome", "bill", "city", "outage", "backup", "roof", "extras", "run"] as const;
type Step = (typeof STEPS)[number];
const QUESTION_STEPS = STEPS.length - 2; // bill..extras

type Backup = "none" | "own" | "buying";

export function SolarAuditApp() {
  const [lang, setLang] = useState<Language>("en");
  const [step, setStep] = useState<Step>("welcome");
  const [byokOpen, setByokOpen] = useState(false);
  const [provider, setProvider] = useState<AiProvider>("gemini");
  const [apiKey, setApiKey] = useState("");
  const [sheet, setSheet] = useState<null | "roof" | "quote">(null);

  // Inputs
  const [demoProfile, setDemoProfile] = useState<string | undefined>(undefined);
  const [billImages, setBillImages] = useState<ClientImageAttachment[]>([]);
  const [applianceImages, setApplianceImages] = useState<ClientImageAttachment[]>([]);
  const [location, setLocation] = useState<GeoPoint | undefined>(undefined);
  const [city, setCity] = useState<string | undefined>(undefined);
  const [gpsState, setGpsState] = useState<"idle" | "busy" | "ok" | "fail">("idle");
  const [loadShedding, setLoadShedding] = useState<number | undefined>(undefined);
  const [backup, setBackup] = useState<Backup | undefined>(undefined);
  const [genKva, setGenKva] = useState(5);
  const [genFuel, setGenFuel] = useState<FuelType>("petrol");
  const [shade, setShade] = useState<ShadeLevel | undefined>(undefined);
  const [roofType, setRoofType] = useState<RoofType>("rcc_flat");
  const [panelTiltDeg, setPanelTiltDeg] = useState(25);
  const [panelAzimuthDeg, setPanelAzimuthDeg] = useState(180);
  const [structureHeightM, setStructureHeightM] = useState(0.6);
  const [obstacles, setObstacles] = useState<Obstacle[]>([]);
  const [frame, setFrame] = useState<FrameMeasurement | undefined>(undefined);
  const [quoteText, setQuoteText] = useState("");
  const [quoteImages, setQuoteImages] = useState<ClientImageAttachment[]>([]);
  const [notes, setNotes] = useState("");

  // Agent
  const [running, setRunning] = useState(false);
  const [auditId, setAuditId] = useState<string | null>(null);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [questions, setQuestions] = useState<AgentQuestion[]>([]);
  const [report, setReport] = useState<AuditReport | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const stepIdx = STEPS.indexOf(step);
  const go = (s: Step) => {
    setStep(s);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const next = () => go(STEPS[Math.min(STEPS.length - 1, stepIdx + 1)]);
  const back = () => go(STEPS[Math.max(0, stepIdx - 1)]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = "ltr";
  }, [lang]);

  function pickCity(c: (typeof CITIES)[number]) {
    setCity(c.name);
    setLocation({ lat: c.lat, lng: c.lng });
    setPanelTiltDeg(recommendedPanelTiltDeg(c.lat));
    setGpsState("idle");
  }

  function locate() {
    if (!navigator.geolocation) return setGpsState("fail");
    setGpsState("busy");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = {
          lat: Math.round(pos.coords.latitude * 10000) / 10000,
          lng: Math.round(pos.coords.longitude * 10000) / 10000,
          accuracyM: Math.round(pos.coords.accuracy),
        };
        setLocation(loc);
        setCity(undefined);
        setPanelTiltDeg(recommendedPanelTiltDeg(loc.lat));
        setGpsState("ok");
      },
      () => setGpsState("fail"),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  async function addImages(files: FileList | null, label: string, cur: ClientImageAttachment[], set: (n: ClientImageAttachment[]) => void, max: number) {
    if (!files) return;
    const added: ClientImageAttachment[] = [];
    for (const f of Array.from(files).slice(0, max - cur.length)) {
      try {
        added.push(await compressImageFile(f, label));
      } catch {
        /* undecodable image — skip */
      }
    }
    set([...cur, ...added].slice(0, max));
    if (added.length) setDemoProfile(undefined);
  }

  const consume = useCallback(async (res: Response) => {
    if (!res.ok || !res.body) {
      const j = (await res.json().catch(() => null)) as { error?: string } | null;
      if (res.status >= 400 && res.status < 500) setQuestions([]);
      throw new Error(j?.error ?? `Server returned HTTP ${res.status}`);
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let sawDone = false;
    let sawError = false;
    const handle = (line: string) => {
      const s = line.trim();
      if (!s) return;
      try {
        const parsed = AgentEvent.safeParse(JSON.parse(s));
        if (!parsed.success) return;
        const ev = parsed.data;
        setEvents((p) => [...p, ev]);
        if (ev.type === "started") setAuditId(ev.auditId);
        else if (ev.type === "question") setQuestions(ev.questions);
        else if (ev.type === "report") {
          setReport(ev.report);
          setQuestions([]);
        } else if (ev.type === "error") {
          sawError = true;
          setStreamError(ev.message);
        } else if (ev.type === "done") {
          sawDone = true;
          if (ev.status !== "awaiting_user") setQuestions([]);
          if (ev.status === "failed" && !sawError) setStreamError("The audit couldn't finish. Check your inputs or AI key and try again.");
        }
      } catch {
        /* partial line */
      }
    };
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      lines.forEach(handle);
    }
    if (buf.trim()) handle(buf);
    if (!sawDone && !sawError) setStreamError("The connection dropped before the audit finished.");
  }, []);

  function headers() {
    const h: Record<string, string> = { "Content-Type": "application/json", "x-ai-provider": provider };
    if (apiKey.trim()) h["x-ai-key"] = apiKey.trim();
    return h;
  }

  async function runAudit(override?: { demo?: "islamabad_home" | "lahore_3phase" }) {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setRunning(true);
    setEvents([]);
    setQuestions([]);
    setReport(null);
    setStreamError(null);
    go("run");

    const demo = override?.demo;
    const shadeNote = shade && shade !== "unknown" ? `Roof shade (owner's estimate): ${shade}.` : "";
    const input: AuditInput = demo
      ? // The server's demo profile supplies the bill, site, obstacles and quote.
        { language: lang, billImages: [], applianceImages: [], quoteImages: [], obstacles: [], site: {}, demoProfile: demo }
      : {
          language: lang,
          billImages: billImages.map(({ mimeType, base64, label }) => ({ mimeType, base64, label })),
          applianceImages: applianceImages.map(({ mimeType, base64, label }) => ({ mimeType, base64, label })),
          quoteImages: quoteImages.map(({ mimeType, base64, label }) => ({ mimeType, base64, label })),
          quoteText: quoteText.trim() || undefined,
          site: {
            location,
            city,
            roofType,
            panelTiltDeg,
            panelAzimuthDeg,
            structureHeightM,
            loadSheddingHoursPerDay: loadShedding,
            generator:
              backup === "own" || backup === "buying"
                ? {
                    kva: genKva,
                    fuel: genFuel,
                    litresPerHour: Math.max(0.8, Math.round(genKva * 0.35 * 10) / 10),
                    fuelPricePkrPerLitre: genFuel === "diesel" ? 265 : 255,
                    maintenancePkrPerYear: 15000,
                    owned: backup === "own",
                    purchasePkr: backup === "own" ? undefined : 240000,
                  }
                : undefined,
          },
          obstacles,
          frame,
          notes: [notes.trim(), shadeNote].filter(Boolean).join("\n") || undefined,
          demoProfile,
        };

    try {
      const res = await fetch("/api/agent", { method: "POST", headers: headers(), body: JSON.stringify({ input }), signal: ac.signal });
      await consume(res);
    } catch (err) {
      if ((err as Error).name !== "AbortError") setStreamError(err instanceof Error ? err.message : "Couldn't reach the agent.");
    } finally {
      setRunning(false);
    }
  }

  async function resume(answers: Record<string, AnswerValue>) {
    if (!auditId) return;
    setRunning(true);
    setStreamError(null);
    setQuestions([]);
    try {
      const res = await fetch("/api/agent", { method: "POST", headers: headers(), body: JSON.stringify({ auditId, answers }) });
      await consume(res);
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : "Couldn't resume the audit.");
    } finally {
      setRunning(false);
    }
  }

  function restart() {
    abortRef.current?.abort();
    setReport(null);
    setEvents([]);
    setQuestions([]);
    setStreamError(null);
    setAuditId(null);
    go("welcome");
  }

  async function share() {
    if (!auditId) return;
    const url = `${window.location.origin}/audit/${auditId}`;
    try {
      if (navigator.share) await navigator.share({ title: "Solar audit", url });
      else await navigator.clipboard.writeText(url);
    } catch {
      /* user cancelled */
    }
  }

  const isQuestion = stepIdx >= 1 && stepIdx <= QUESTION_STEPS;
  const ur = lang === "ur";

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col px-4 pt-[max(1rem,env(safe-area-inset-top))]">
      {/* Header */}
      <header className="no-print flex items-center justify-between py-3">
        <button type="button" onClick={restart} aria-label="Home">
          <Wordmark />
        </button>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setLang((l) => (l === "en" ? "ur" : "en"))} className="btn-sm bg-card" aria-label="Switch language">
            {ur ? "EN" : "اردو"}
          </button>
          <button type="button" onClick={() => setByokOpen(true)} className="btn-sm relative w-10 bg-card px-0" aria-label="AI settings">
            <KeyRound className="h-4 w-4" />
            {apiKey && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-green-deep" />}
          </button>
        </div>
      </header>

      {isQuestion && (
        <div className="no-print mt-3">
          <Progress value={(stepIdx - 1) / QUESTION_STEPS} label={t(lang, "Your progress", "آپ کی پیش رفت")} />
        </div>
      )}

      <main key={step} className="flex-1 pb-36 pt-6">
        {/* ── Welcome ── */}
        {step === "welcome" && (
          <section className="flex min-h-[calc(100dvh-9rem)] flex-col">
            <div className="rise flex flex-1 items-center justify-center">
              <HouseArt className="w-full max-w-[380px]" />
            </div>
            <h1 className="rise-2 mt-6 text-[34px] font-semibold leading-[1.15] tracking-tight">
              {t(lang, "Get the right solar for your home", "اپنے گھر کے لیے صحیح سولر")}
            </h1>
            <div className="rise-3 mt-8 space-y-3">
              <button type="button" className="btn w-full" onClick={next}>
                {t(lang, "Get started", "شروع کریں")} <ArrowRight className="h-4 w-4" />
              </button>
              <div className="flex items-center justify-center gap-2 text-xs text-muted">
                <span>{t(lang, "Try a demo:", "ڈیمو:")}</span>
                <button type="button" className="btn-sm bg-card" onClick={() => runAudit({ demo: "islamabad_home" })}>
                  {t(lang, "Islamabad", "اسلام آباد")}
                </button>
                <button type="button" className="btn-sm bg-card" onClick={() => runAudit({ demo: "lahore_3phase" })}>
                  {t(lang, "Lahore", "لاہور")}
                </button>
              </div>
            </div>
          </section>
        )}

        {/* ── Bill ── */}
        {step === "bill" && (
          <StepBody title={t(lang, "Snap your electricity bill", "اپنے بجلی کے بل کی تصویر لیں")} art={<BillArt className="h-40" />}>
            <PhotoPicker
              images={billImages}
              max={3}
              onAdd={(f) => addImages(f, "Electricity bill", billImages, setBillImages, 3)}
              onRemove={(id) => setBillImages((b) => b.filter((x) => x.id !== id))}
              label={t(lang, "Add bill photo", "بل کی تصویر")}
              icon={<Camera className="h-6 w-6" />}
            />
          </StepBody>
        )}

        {/* ── City ── */}
        {step === "city" && (
          <StepBody title={t(lang, "Where is your home?", "آپ کا گھر کہاں ہے؟")} art={<StreetArt className="h-36" />}>
            <Tile on={gpsState === "ok"} onClick={locate} className="w-full flex-row py-4">
              <LocateFixed className={`h-5 w-5 ${gpsState === "busy" ? "animate-pulse" : ""}`} />
              {gpsState === "busy"
                ? t(lang, "Locating…", "تلاش…")
                : gpsState === "ok"
                  ? t(lang, "Using my location", "میرا مقام")
                  : gpsState === "fail"
                    ? t(lang, "Location off — pick a city", "شہر منتخب کریں")
                    : t(lang, "Use my location", "میرا مقام استعمال کریں")}
            </Tile>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {CITIES.map((c) => (
                <Tile key={c.name} on={city === c.name} onClick={() => pickCity(c)} className="py-5">
                  {ur ? c.ur : c.name}
                </Tile>
              ))}
            </div>
          </StepBody>
        )}

        {/* ── Outage ── */}
        {step === "outage" && (
          <StepBody title={t(lang, "Hours without power each day?", "روزانہ کتنے گھنٹے بجلی نہیں ہوتی؟")}>
            <div className="card pt-6">
              <ArcGauge value={loadShedding ?? 0} min={0} max={16} step={1} onChange={setLoadShedding} minLabel="0h" maxLabel="16h" ariaLabel="Load-shedding hours per day">
                <OutageArt className="h-12" />
                <span className="text-[44px] font-semibold leading-none tracking-tight">
                  {loadShedding === undefined ? "—" : loadShedding}
                  <span className="ml-1 text-lg font-medium text-muted">h</span>
                </span>
              </ArcGauge>
              <div className="-mt-2 flex items-center justify-center gap-3">
                <button type="button" className="btn-round bg-soft" aria-label="Less" onClick={() => setLoadShedding(Math.max(0, (loadShedding ?? 0) - 1))}>
                  <Minus className="h-4 w-4" />
                </button>
                <button type="button" className={`btn-sm h-14 px-5 ${loadShedding === undefined ? "bg-green" : "bg-soft"}`} onClick={() => setLoadShedding(undefined)}>
                  {t(lang, "Not sure", "معلوم نہیں")}
                </button>
                <button type="button" className="btn-round bg-soft" aria-label="More" onClick={() => setLoadShedding(Math.min(16, (loadShedding ?? 0) + 1))}>
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>
          </StepBody>
        )}

        {/* ── Backup ── */}
        {step === "backup" && (
          <StepBody title={t(lang, "Any backup power now?", "کوئی بیک اپ بجلی ہے؟")} art={<GeneratorArt className="h-32" />}>
            <div className="grid grid-cols-3 gap-3">
              {(
                [
                  ["none", t(lang, "None", "کوئی نہیں")],
                  ["own", t(lang, "Generator", "جنریٹر")],
                  ["buying", t(lang, "Buying one", "خریدنا ہے")],
                ] as const
              ).map(([v, l]) => (
                <Tile key={v} on={backup === v} onClick={() => setBackup(v)} className="py-6">
                  {l}
                </Tile>
              ))}
            </div>
            {(backup === "own" || backup === "buying") && (
              <div className="card rise mt-3 space-y-4">
                <div className="flex gap-2">
                  {(["petrol", "diesel", "gas"] as const).map((f) => (
                    <button key={f} type="button" onClick={() => setGenFuel(f)} className={`btn-sm flex-1 capitalize ${genFuel === f ? "bg-green" : ""}`}>
                      {f}
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between">
                  <span className="label">{t(lang, "Size", "سائز")}</span>
                  <div className="flex items-center gap-3">
                    <button type="button" className="btn-round h-10 w-10 bg-soft" aria-label="Smaller" onClick={() => setGenKva((k) => Math.max(1, k - 0.5))}>
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="w-16 text-center text-lg font-semibold">{genKva} kVA</span>
                    <button type="button" className="btn-round h-10 w-10 bg-soft" aria-label="Bigger" onClick={() => setGenKva((k) => Math.min(25, k + 0.5))}>
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </StepBody>
        )}

        {/* ── Roof ── */}
        {step === "roof" && (
          <StepBody title={t(lang, "Does your roof get sunlight?", "کیا چھت پر دھوپ آتی ہے؟")}>
            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  ["clear", t(lang, "Sun all day", "سارا دن دھوپ")],
                  ["some", t(lang, "Some shade", "کچھ سایہ")],
                  ["heavy", t(lang, "Heavy shade", "زیادہ سایہ")],
                  ["unknown", t(lang, "Not sure", "معلوم نہیں")],
                ] as const
              ).map(([v, l]) => (
                <Tile key={v} on={shade === v} onClick={() => setShade(v)} className="aspect-[4/4.4] p-3">
                  <HouseArt shade={v} compact className="w-full" />
                  {l}
                </Tile>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              {(
                [
                  ["rcc_flat", t(lang, "Flat roof", "سیدھی چھت")],
                  ["tin_sloped", t(lang, "Sloped / tin", "ڈھلوان")],
                ] as const
              ).map(([v, l]) => (
                <button key={v} type="button" onClick={() => setRoofType(v)} className={`btn-sm h-12 flex-1 ${roofType === v ? "bg-green" : "bg-card"}`}>
                  {l}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setSheet("roof")} className="card mt-3 flex w-full items-center gap-3 p-4 text-left">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-green-soft text-green-deep">
                <Ruler className="h-5 w-5" />
              </span>
              <span className="flex-1">
                <span className="block text-sm font-semibold">{t(lang, "Measure with your phone", "فون سے ناپیں")}</span>
                <span className="text-xs text-muted">
                  {obstacles.length
                    ? t(lang, `${obstacles.length} obstacle(s) added`, `${obstacles.length} رکاوٹیں`)
                    : t(lang, "Walls, tanks, trees · tilt", "دیواریں، ٹینک، درخت")}
                </span>
              </span>
              <ArrowRight className="h-4 w-4 text-muted" />
            </button>
          </StepBody>
        )}

        {/* ── Extras ── */}
        {step === "extras" && (
          <StepBody title={t(lang, "Anything else?", "کچھ اور؟")}>
            <div className="grid grid-cols-2 gap-3">
              <label className="tile cursor-pointer py-6">
                <Refrigerator className="h-6 w-6" />
                {t(lang, "Old appliances", "پرانے آلات")}
                {applianceImages.length > 0 && <span className="chip bg-green-soft text-green-deep">{applianceImages.length}</span>}
                <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => addImages(e.target.files, "Home appliance", applianceImages, setApplianceImages, 12)} />
              </label>
              <button type="button" className="tile py-6" data-on={!!(quoteText.trim() || quoteImages.length)} onClick={() => setSheet("quote")}>
                <FileText className="h-6 w-6" />
                {t(lang, "Installer quote", "انسٹالر کوٹیشن")}
              </button>
            </div>
            {applianceImages.length > 0 && (
              <Thumbs images={applianceImages} onRemove={(id) => setApplianceImages((a) => a.filter((x) => x.id !== id))} />
            )}
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t(lang, "Notes (optional) — e.g. 2 ACs, work from home", "نوٹس (اختیاری)")}
              className="mt-3 w-full resize-none rounded-[24px] bg-card p-5 text-[15px] outline-none ring-green placeholder:text-muted focus:ring-2"
            />
          </StepBody>
        )}

        {/* ── Run / Result ── */}
        {step === "run" &&
          (report && !running && questions.length === 0 ? (
            <ReportView report={report} lang={lang} onShare={auditId ? share : undefined} />
          ) : (
            <AgentRun events={events} running={running} questions={questions} error={streamError} lang={lang} onAnswer={resume} onRetry={() => runAudit()} />
          ))}
      </main>

      {/* Bottom bar */}
      {isQuestion && (
        <nav className="no-print fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-bg via-bg to-bg/0 pb-[max(1rem,env(safe-area-inset-bottom))] pt-6">
          <div className="mx-auto flex max-w-[480px] items-center gap-3 px-4">
            <Dots count={QUESTION_STEPS} active={stepIdx - 1} />
            <div className="flex-1" />
            <button type="button" onClick={back} className="btn-round" aria-label="Back">
              <ArrowLeft className="h-5 w-5" />
            </button>
            {step === "extras" ? (
              <button type="button" onClick={() => runAudit()} className="btn">
                <Zap className="h-4 w-4" /> {t(lang, "Run audit", "آڈٹ کریں")}
              </button>
            ) : (
              <button type="button" onClick={next} className="btn px-9">
                {t(lang, "Next", "اگلا")}
              </button>
            )}
          </div>
        </nav>
      )}

      {step === "run" && report && !running && (
        <nav className="no-print fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-bg via-bg to-bg/0 pb-[max(1rem,env(safe-area-inset-bottom))] pt-6">
          <div className="mx-auto flex max-w-[480px] items-center gap-2 px-4">
            <button type="button" onClick={restart} className="btn-round" aria-label="Start over">
              <RotateCcw className="h-5 w-5" />
            </button>
            <button type="button" onClick={() => setSheet("roof")} className="btn flex-1 bg-card px-4">
              <Ruler className="h-4 w-4" /> {t(lang, "Roof", "چھت")}
            </button>
            <button type="button" onClick={() => setSheet("quote")} className="btn flex-1 px-4">
              <FileText className="h-4 w-4" /> {t(lang, "Quote", "کوٹیشن")}
            </button>
          </div>
        </nav>
      )}

      <Sheet open={sheet === "roof"} onClose={() => setSheet(null)} title={t(lang, "Roof & shade", "چھت اور سایہ")}>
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
          onUpdateSite={(p) => {
            if (p.location) setLocation(p.location);
            if (p.city) setCity(p.city);
            if (p.roofType) setRoofType(p.roofType);
            if (p.panelTiltDeg !== undefined) setPanelTiltDeg(p.panelTiltDeg);
            if (p.panelAzimuthDeg !== undefined) setPanelAzimuthDeg(p.panelAzimuthDeg);
            if (p.structureHeightM !== undefined) setStructureHeightM(p.structureHeightM);
          }}
          onObstaclesChange={setObstacles}
          onCaptureFrame={setFrame}
        />
      </Sheet>

      <Sheet open={sheet === "quote"} onClose={() => setSheet(null)} title={t(lang, "Check a quote", "کوٹیشن چیک کریں")}>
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
      </Sheet>

      <ByokSettingsModal open={byokOpen} onClose={() => setByokOpen(false)} provider={provider} onProviderChange={setProvider} apiKey={apiKey} onApiKeyChange={setApiKey} lang={lang} />
    </div>
  );
}

function StepBody({ title, art, children }: { title: string; art?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section>
      <h1 className="rise text-[26px] font-medium leading-snug tracking-tight">{title}</h1>
      {art && <div className="rise-2 my-6 flex justify-center">{art}</div>}
      <div className={`rise-3 ${art ? "" : "mt-6"}`}>{children}</div>
    </section>
  );
}

function PhotoPicker({ images, max, onAdd, onRemove, label, icon }: { images: ClientImageAttachment[]; max: number; onAdd: (f: FileList | null) => void; onRemove: (id: string) => void; label: string; icon: React.ReactNode }) {
  return (
    <div>
      {images.length < max && (
        <label className="tile w-full cursor-pointer border-2 border-dashed border-line py-8 text-ink">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-green">{icon}</span>
          {label}
          <input type="file" accept="image/*" capture="environment" multiple className="sr-only" onChange={(e) => onAdd(e.target.files)} />
        </label>
      )}
      <Thumbs images={images} onRemove={onRemove} />
    </div>
  );
}

function Thumbs({ images, onRemove }: { images: ClientImageAttachment[]; onRemove: (id: string) => void }) {
  if (!images.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {images.map((img) => (
        <div key={img.id} className="relative">
          <Image src={img.previewUrl} alt={img.label ?? "Photo"} width={72} height={72} unoptimized className="h-[72px] w-[72px] rounded-2xl object-cover" />
          <button type="button" onClick={() => onRemove(img.id)} aria-label="Remove photo" className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-ink text-white">
            <X className="h-3 w-3" />
          </button>
        </div>
      ))}
    </div>
  );
}
