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
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  Refrigerator,
  RotateCcw,
  Ruler,
  ShieldAlert,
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

const STEPS = ["welcome", "location", "bill", "outage", "backup", "roof", "extras", "run"] as const;
type Step = (typeof STEPS)[number];
const QUESTION_STEPS = STEPS.length - 2; // location..extras

type Backup = "none" | "own" | "buying";
type PermState = "checking" | "prompt" | "granted" | "denied" | "unsupported";
type GpsTrackState = "idle" | "busy" | "tracking" | "unavailable";

export function SolarAuditApp() {
  const [lang, setLang] = useState<Language>("en");
  const [step, setStep] = useState<Step>("welcome");
  const [byokOpen, setByokOpen] = useState(false);
  const [provider, setProvider] = useState<AiProvider>("gemini");
  const [apiKey, setApiKey] = useState("");
  const [sheet, setSheet] = useState<null | "roof" | "quote">(null);

  // Live GPS permission & tracking
  const [permState, setPermState] = useState<PermState>("checking");
  const [gpsState, setGpsState] = useState<GpsTrackState>("idle");
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [location, setLocation] = useState<GeoPoint | undefined>(undefined);
  const [city, setCity] = useState<string | undefined>(undefined);
  const [regionLabel, setRegionLabel] = useState<string | undefined>(undefined);
  const [lastFixAt, setLastFixAt] = useState<number | undefined>(undefined);
  const watchIdRef = useRef<number | null>(null);
  const lastGeocodedRef = useRef<{ lat: number; lng: number } | null>(null);

  // Inputs
  const [billImages, setBillImages] = useState<ClientImageAttachment[]>([]);
  const [applianceImages, setApplianceImages] = useState<ClientImageAttachment[]>([]);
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

  const stopWatching = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const reverseGeocode = useCallback(async (lat: number, lng: number) => {
    const prev = lastGeocodedRef.current;
    if (prev && Math.abs(prev.lat - lat) < 0.005 && Math.abs(prev.lng - lng) < 0.005) {
      return;
    }
    lastGeocodedRef.current = { lat, lng };
    try {
      const res = await fetch(`/api/geocode?lat=${lat}&lng=${lng}`);
      if (!res.ok) return;
      const data = (await res.json()) as { city?: string | null; displayName?: string | null };
      if (data.city) setCity(data.city);
      if (data.displayName) setRegionLabel(data.displayName);
    } catch {
      // Non-fatal: GPS coordinates are still valid
    }
  }, []);

  const handlePosition = useCallback(
    (pos: GeolocationPosition) => {
      const loc: GeoPoint = {
        lat: Math.round(pos.coords.latitude * 10000) / 10000,
        lng: Math.round(pos.coords.longitude * 10000) / 10000,
        accuracyM: Math.round(pos.coords.accuracy),
      };
      setLocation(loc);
      setPermState("granted");
      setGpsState("tracking");
      setGpsError(null);
      setLastFixAt(Date.now());
      setPanelTiltDeg(recommendedPanelTiltDeg(loc.lat));
      void reverseGeocode(loc.lat, loc.lng);
    },
    [reverseGeocode],
  );

  const handleGeoError = useCallback(
    (err: GeolocationPositionError) => {
      if (err.code === 1) {
        stopWatching();
        setPermState("denied");
        setGpsState("idle");
        setLocation(undefined);
        setCity(undefined);
        setRegionLabel(undefined);
        setGpsError(err.message || "Location permission denied.");
      } else {
        setGpsState("unavailable");
        setGpsError(err.message || "Unable to read GPS signal.");
      }
    },
    [stopWatching],
  );

  const startTracking = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setPermState("unsupported");
      setGpsError("Geolocation is not supported by this browser.");
      return;
    }

    if (navigator.permissions?.query) {
      try {
        const status = await navigator.permissions.query({ name: "geolocation" });
        setPermState(status.state);
        if (status.state === "denied") {
          stopWatching();
          setGpsState("idle");
          setGpsError("Location permission is blocked in your browser settings.");
          return;
        }
      } catch {
        // Continue to direct geolocation call
      }
    }

    setGpsState("busy");
    setGpsError(null);

    navigator.geolocation.getCurrentPosition(handlePosition, handleGeoError, {
      enableHighAccuracy: true,
      timeout: 12000,
      maximumAge: 10000,
    });

    if (watchIdRef.current === null) {
      watchIdRef.current = navigator.geolocation.watchPosition(handlePosition, handleGeoError, {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 10000,
      });
    }
  }, [handleGeoError, handlePosition, stopWatching]);

  // Monitor browser geolocation permission state & start live tracking automatically when granted
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      queueMicrotask(() => setPermState("unsupported"));
      return;
    }

    let active = true;
    let permStatus: PermissionStatus | null = null;

    const onPermChange = () => {
      if (!active || !permStatus) return;
      setPermState(permStatus.state);
      if (permStatus.state === "granted") {
        void startTracking();
      } else if (permStatus.state === "denied") {
        stopWatching();
        setGpsState("idle");
        setLocation(undefined);
        setCity(undefined);
        setRegionLabel(undefined);
      }
    };

    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "geolocation" })
        .then((status) => {
          if (!active) return;
          permStatus = status;
          setPermState(status.state);
          status.addEventListener("change", onPermChange);
          if (status.state === "granted") {
            void startTracking();
          }
        })
        .catch(() => {
          if (active) setPermState("prompt");
        });
    } else {
      queueMicrotask(() => {
        if (active) setPermState("prompt");
      });
    }

    return () => {
      active = false;
      permStatus?.removeEventListener("change", onPermChange);
      stopWatching();
    };
  }, [startTracking, stopWatching]);

  function handleGetStarted() {
    if (permState !== "granted" || !location) {
      void startTracking();
    }
    go("location");
  }

  async function addImages(
    files: FileList | null,
    label: string,
    cur: ClientImageAttachment[],
    set: (n: ClientImageAttachment[]) => void,
    max: number,
  ) {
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

  async function runAudit() {
    if (!location) {
      void startTracking();
      go("location");
      return;
    }

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setRunning(true);
    setEvents([]);
    setQuestions([]);
    setReport(null);
    setStreamError(null);
    go("run");

    const shadeNote = shade && shade !== "unknown" ? `Roof shade (owner's estimate): ${shade}.` : "";
    const input: AuditInput = {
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
      if (navigator.share) await navigator.share({ title: "Solar AI audit", url });
      else await navigator.clipboard.writeText(url);
    } catch {
      /* user cancelled */
    }
  }

  const locationGateBlocking = step !== "welcome" && (permState !== "granted" || !location);
  const isQuestion = !locationGateBlocking && stepIdx >= 1 && stepIdx <= QUESTION_STEPS;
  const ur = lang === "ur";

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col px-4 pt-[max(1rem,env(safe-area-inset-top))]">
      {/* Header */}
      <header className="no-print flex items-center justify-between py-3">
        <button type="button" onClick={restart} aria-label="Home">
          <Wordmark />
        </button>
        <div className="flex items-center gap-2">
          {location && (
            <span className="hidden items-center gap-1.5 rounded-full bg-card px-2.5 py-1 text-[11px] font-medium text-green-deep sm:inline-flex">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-deep" />
              {city ?? `${location.lat.toFixed(2)}, ${location.lng.toFixed(2)}`}
            </span>
          )}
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

      <main key={locationGateBlocking ? `gate-${permState}` : step} className="flex-1 pb-36 pt-6">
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
              <button type="button" className="btn w-full" onClick={handleGetStarted}>
                {t(lang, "Get started", "شروع کریں")} <ArrowRight className="h-4 w-4" />
              </button>
              <div className="flex items-center justify-center gap-2 text-xs text-muted">
                <LocateFixed className={`h-3.5 w-3.5 ${location ? "text-green-deep" : ""}`} />
                {location
                  ? t(
                      lang,
                      `Tracking live location: ${regionLabel ?? `${location.lat.toFixed(4)}, ${location.lng.toFixed(4)}`}`,
                      `لائیو مقام: ${regionLabel ?? `${location.lat.toFixed(4)}, ${location.lng.toFixed(4)}`}`,
                    )
                  : permState === "denied"
                    ? t(lang, "Location permission required to continue", "جاری رکھنے کے لیے لوکیشن کی اجازت دیں")
                    : t(lang, "Uses live GPS, sun data & market prices", "لائیو جی پی ایس، سورج اور مارکیٹ ڈیٹا")}
              </div>
            </div>
          </section>
        )}

        {/* ── Mandatory Allow Location Gate ── */}
        {locationGateBlocking && (
          <LocationGateScreen
            lang={lang}
            permState={permState}
            gpsState={gpsState}
            gpsError={gpsError}
            onAllow={() => void startTracking()}
            onBack={() => go("welcome")}
          />
        )}

        {/* ── Live Tracked Location ── */}
        {!locationGateBlocking && step === "location" && location && (
          <StepBody title={t(lang, "Live location tracked", "آپ کا لائیو مقام")} art={<StreetArt className="h-36" />}>
            <div className="card space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-green-soft text-green-deep">
                    <MapPin className="h-5 w-5" />
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-green-soft px-2.5 py-0.5 text-[11px] font-semibold text-green-deep">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-deep" />
                        {gpsState === "busy" ? t(lang, "Updating GPS…", "اپڈیٹ ہو رہا ہے…") : t(lang, "Tracking live", "لائیو ٹریکنگ")}
                      </span>
                    </div>
                    <h2 className="mt-2 text-lg font-semibold text-ink">
                      {regionLabel ?? city ?? t(lang, "Detecting city name…", "شہر تلاش کیا جا رہا ہے…")}
                    </h2>
                    <p className="mt-0.5 tabular-nums text-xs text-muted">
                      {location.lat.toFixed(4)}, {location.lng.toFixed(4)}
                      {location.accuracyM !== undefined ? ` · ±${location.accuracyM} m` : ""}
                      {lastFixAt ? ` · ${new Date(lastFixAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-2xl bg-soft px-3 py-2.5">
                  <div className="text-muted">{t(lang, "Recommended tilt", "تجویز کردہ جھکاؤ")}</div>
                  <div className="mt-0.5 text-sm font-semibold tabular-nums text-ink">{panelTiltDeg}°</div>
                </div>
                <div className="rounded-2xl bg-soft px-3 py-2.5">
                  <div className="text-muted">{t(lang, "Market search area", "مارکیٹ علاقہ")}</div>
                  <div className="mt-0.5 truncate text-sm font-semibold text-ink">
                    {city ?? t(lang, "Pakistan live", "پاکستان لائیو")}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void startTracking()}
                disabled={gpsState === "busy"}
                className="btn-sm w-full justify-center bg-soft py-2.5"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${gpsState === "busy" ? "animate-spin" : ""}`} />
                {gpsState === "busy"
                  ? t(lang, "Refreshing GPS…", "ریفریش ہو رہا ہے…")
                  : t(lang, "Update live location", "مقام اپڈیٹ کریں")}
              </button>
            </div>
          </StepBody>
        )}

        {/* ── Bill ── */}
        {!locationGateBlocking && step === "bill" && (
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

        {/* ── Outage ── */}
        {!locationGateBlocking && step === "outage" && (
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
        {!locationGateBlocking && step === "backup" && (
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
        {!locationGateBlocking && step === "roof" && (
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
        {!locationGateBlocking && step === "extras" && (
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
                {t(lang, "Quote & live prices", "کوٹیشن اور لائیو ریٹ")}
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
        {!locationGateBlocking && step === "run" &&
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

      {!locationGateBlocking && step === "run" && report && !running && (
        <nav className="no-print fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-bg via-bg to-bg/0 pb-[max(1rem,env(safe-area-inset-bottom))] pt-6">
          <div className="mx-auto flex max-w-[480px] items-center gap-2 px-4">
            <button type="button" onClick={restart} className="btn-round" aria-label="Start over">
              <RotateCcw className="h-5 w-5" />
            </button>
            <button type="button" onClick={() => setSheet("roof")} className="btn flex-1 bg-card px-4">
              <Ruler className="h-4 w-4" /> {t(lang, "Roof", "چھت")}
            </button>
            <button type="button" onClick={() => setSheet("quote")} className="btn flex-1 px-4">
              <FileText className="h-4 w-4" /> {t(lang, "Quote & Prices", "کوٹیشن")}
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

      <Sheet open={sheet === "quote"} onClose={() => setSheet(null)} title={t(lang, "Quote & live market prices", "کوٹیشن اور لائیو مارکیٹ")}>
        <QuoteAuditorPanel
          quoteText={quoteText}
          onQuoteTextChange={setQuoteText}
          quoteImages={quoteImages}
          onQuoteImagesChange={setQuoteImages}
          design={report?.design}
          city={city}
          provider={provider}
          apiKey={apiKey}
          lang={lang}
        />
      </Sheet>

      <ByokSettingsModal open={byokOpen} onClose={() => setByokOpen(false)} provider={provider} onProviderChange={setProvider} apiKey={apiKey} onApiKeyChange={setApiKey} lang={lang} />
    </div>
  );
}

function LocationGateScreen({
  lang,
  permState,
  gpsState,
  gpsError,
  onAllow,
  onBack,
}: {
  lang: Language;
  permState: PermState;
  gpsState: GpsTrackState;
  gpsError: string | null;
  onAllow: () => void;
  onBack: () => void;
}) {
  const denied = permState === "denied";
  const unsupported = permState === "unsupported";
  const busy = gpsState === "busy" || permState === "checking";

  return (
    <section className="rise flex min-h-[calc(100dvh-11rem)] flex-col justify-center">
      <div className="card space-y-5 p-6 text-center">
        <div
          className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full ${
            denied || unsupported ? "bg-red-50 text-red-600" : "bg-green-soft text-green-deep"
          }`}
        >
          {denied || unsupported ? (
            <ShieldAlert className="h-8 w-8" />
          ) : (
            <LocateFixed className={`h-8 w-8 ${busy ? "animate-pulse" : ""}`} />
          )}
        </div>

        <div className="space-y-2">
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-ink">
            {denied
              ? t(lang, "Allow location access", "لوکیشن کی اجازت دیں")
              : unsupported
                ? t(lang, "Location unavailable", "لوکیشن دستیاب نہیں")
                : busy
                  ? t(lang, "Tracking your location…", "آپ کا مقام تلاش ہو رہا ہے…")
                  : t(lang, "Turn on live location", "لائیو لوکیشن آن کریں")}
          </h1>
          <p className="text-sm leading-relaxed text-muted">
            {denied
              ? t(
                  lang,
                  "Location access is blocked. Solar AI requires live GPS tracking to measure sunlight for your roof, calculate optimal panel tilt, and check local Facebook Marketplace, OLX & Daraz prices.",
                  "لوکیشن کی اجازت بند ہے۔ سولر اے آئی کو آپ کی چھت کی دھوپ، پینل کے زاویے اور مقامی فیس بک مارکیٹ پلیس، او ایل ایکس اور دراز کے ریٹ چیک کرنے کے لیے لائیو لوکیشن درکار ہے۔",
                )
              : t(
                  lang,
                  "Solar AI tracks your live GPS location to fetch real NASA sunlight hours, panel tilt, and local marketplace prices — nothing is hardcoded.",
                  "سولر اے آئی اصل ناسا دھوپ کا ڈیٹا، پینل کا زاویہ اور مقامی مارکیٹ کی قیمتیں لانے کے لیے آپ کی لائیو لوکیشن ٹریک کرتا ہے۔",
                )}
          </p>
        </div>

        {(denied || gpsError) && (
          <div className="rounded-2xl bg-soft p-4 text-left text-xs text-ink space-y-1.5">
            {denied && (
              <>
                <div className="font-semibold">
                  {t(lang, "How to enable location:", "لوکیشن آن کرنے کا طریقہ:")}
                </div>
                <ol className="list-decimal space-y-1 pl-4 text-muted">
                  <li>{t(lang, "Click the lock / site settings icon in your browser address bar.", "براؤزر کے ایڈریس بار میں لاک یا سیٹنگز آئیکن پر کلک کریں۔")}</li>
                  <li>{t(lang, "Change Location permission to Allow.", "Location کی اجازت کو Allow پر سیٹ کریں۔")}</li>
                  <li>{t(lang, "Tap Check again below.", "نیچے دوبارہ چیک کریں پر کلک کریں۔")}</li>
                </ol>
              </>
            )}
            {gpsError && (
              <div className="text-red-700">{gpsError}</div>
            )}
          </div>
        )}

        <div className="space-y-2 pt-1">
          {!unsupported && (
            <button type="button" onClick={onAllow} disabled={busy} className="btn w-full">
              <LocateFixed className="h-4 w-4" />
              {busy
                ? t(lang, "Waiting for permission…", "اجازت کا انتظار…")
                : denied || gpsState === "unavailable"
                  ? t(lang, "Check again & allow location", "دوبارہ چیک کریں")
                  : t(lang, "Allow location", "لوکیشن کی اجازت دیں")}
            </button>
          )}
          <button type="button" onClick={onBack} className="btn-sm w-full justify-center bg-soft py-2.5 text-muted">
            <ArrowLeft className="h-3.5 w-3.5" /> {t(lang, "Back", "واپس")}
          </button>
        </div>
      </div>
    </section>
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
