"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  ChevronRight,
  CircleHelp,
  Globe,
  History,
  KeyRound,
  LocateFixed,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sun,
  Sunrise,
  Sunset,
  UserRound,
  Video,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import {
  AgentEvent,
  AuditRecord,
  type AgentQuestion,
  type AiProvider,
  type AnswerValue,
  type AuditInput,
  type AuditReport,
  type FrameMeasurement,
  type FuelType,
  type GeoPoint,
  type Language,
  type MeterPhase,
  type Obstacle,
  type RoofType,
  type ScenarioKind,
} from "@/contracts";
import { recommendedPanelTiltDeg } from "@/sensors/sunAlign";
import { ByokSettingsModal } from "./ByokSettingsModal";
import { BottomNav, type AppTab } from "./BottomNav";
import { MapTab } from "./MapTab";
import { MarketTab } from "./MarketTab";
import { InstallerTab } from "./InstallerTab";
import { RoofScanner, type RoofScanResult } from "./RoofScanner";
import { RoofDiagram } from "./RoofAnnotated";
import { AgentRun } from "./AgentRun";
import { ReportView, SCENARIO_LABELS } from "./ReportView";
import { LanguagePicker, Splash, Tour, WELCOME_TOUR, onboardingStore } from "./Onboarding";
import { compressImageFile, type ClientImageAttachment } from "./imageUtils";
import { BillArt, GeneratorArt, HouseArt, OutageArt, StreetArt, Wordmark } from "./ui/Art";
import { ArcGauge, Dots, Progress, Sheet, Tile, pkr, t } from "./ui/kit";

const HISTORY_KEY = "solarai.history";

interface SavedAudit {
  id: string;
  best: ScenarioKind;
  pvKw?: number;
  capexPkr: number;
  annualNetSavingsPkr: number;
  city?: string;
  createdAt: string;
}

function readHistory(): SavedAudit[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedAudit[]).slice(0, 8) : [];
  } catch {
    return [];
  }
}

function saveToHistory(report: AuditReport): SavedAudit[] {
  const bestScenario = report.scenarios.find((s) => s.kind === report.recommendation.best);
  const entry: SavedAudit = {
    id: report.id,
    best: report.recommendation.best,
    pvKw: bestScenario?.design?.pvKw,
    capexPkr: bestScenario?.capexPkr ?? 0,
    annualNetSavingsPkr: bestScenario?.annualNetSavingsPkr ?? 0,
    city: report.site.city,
    createdAt: report.createdAt,
  };
  const next = [entry, ...readHistory().filter((x) => x.id !== entry.id)].slice(0, 8);
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    /* private mode / quota */
  }
  return next;
}

const STEPS = ["welcome", "location", "bill", "budget", "outage", "backup", "roof", "run"] as const;
type Step = (typeof STEPS)[number];
const QUESTION_STEPS = STEPS.length - 2; // location..roof

/** Roof photos, one per direction. East/South/West are the sides whose shade matters for panels. */
const ROOF_DIRS = ["E", "S", "W"] as const;
type RoofDir = (typeof ROOF_DIRS)[number];

const BUDGET_PRESETS: Array<{ value: number; en: string; ur: string; hintEn: string; hintUr: string }> = [
  { value: 400_000, en: "Under Rs 4 lakh", ur: "4 لاکھ سے کم", hintEn: "Starter / swaps", hintUr: "آسان آغاز" },
  { value: 800_000, en: "Rs 4–8 lakh", ur: "4 سے 8 لاکھ", hintEn: "3–5 kW setup", hintUr: "3 تا 5 کلو واٹ" },
  { value: 1_500_000, en: "Rs 8–15 lakh", ur: "8 سے 15 لاکھ", hintEn: "Hybrid + battery", hintUr: "ہائبرڈ + بیٹری" },
  { value: 2_500_000, en: "Rs 15 lakh+", ur: "15 لاکھ سے زیادہ", hintEn: "Full home + lithium", hintUr: "مکمل گھر + لیتھیم" },
];

type Backup = "none" | "own" | "buying";
type PermState = "checking" | "prompt" | "granted" | "denied" | "unsupported";
type GpsTrackState = "idle" | "busy" | "tracking" | "unavailable";

export function SolarAuditApp() {
  const [lang, setLangState] = useState<Language>("en");
  // First run: ask language, then the spotlight tour. "boot" = storage not read yet.
  const [onboard, setOnboard] = useState<"boot" | "lang" | "tour" | "done">("boot");
  // Logo first on every start; the language picker / tour only after it.
  const [splash, setSplash] = useState(true);
  useEffect(() => {
    const id = window.setTimeout(() => setSplash(false), 1650);
    return () => window.clearTimeout(id);
  }, []);
  const setLang = (l: Language | ((p: Language) => Language)) =>
    setLangState((prev) => {
      const v = typeof l === "function" ? l(prev) : l;
      onboardingStore.saveLang(v);
      return v;
    });
  const [tab, setTab] = useState<AppTab>("home");
  const [step, setStep] = useState<Step>("welcome");
  const [byokOpen, setByokOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [marketImprovements, setMarketImprovements] = useState(0);
  const [provider, setProvider] = useState<AiProvider>("gemini");
  const [apiKey, setApiKey] = useState("");
  const [roofScan, setRoofScan] = useState<RoofScanResult | null>(null);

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
  const [billUnits, setBillUnits] = useState<number | undefined>(undefined);
  const [billSanctionedKw, setBillSanctionedKw] = useState<number | undefined>(undefined);
  const [billPhase, setBillPhase] = useState<MeterPhase | undefined>(undefined);
  const [budgetPkr, setBudgetPkr] = useState<number | undefined>(undefined);
  const [loadShedding, setLoadShedding] = useState<number | undefined>(undefined);
  const [backup, setBackup] = useState<Backup | undefined>(undefined);
  const [genKva, setGenKva] = useState(5);
  const [genFuel, setGenFuel] = useState<FuelType>("petrol");
  const [roofShots, setRoofShots] = useState<Partial<Record<RoofDir, ClientImageAttachment>>>({});
  const [roofType, setRoofType] = useState<RoofType>("rcc_flat");
  const [panelTiltDeg, setPanelTiltDeg] = useState(25);
  const [panelAzimuthDeg] = useState(180);
  const [structureHeightM] = useState(0.6);
  const [obstacles, setObstacles] = useState<Obstacle[]>([]);
  const [frame] = useState<FrameMeasurement | undefined>(undefined);
  const [quoteText, setQuoteText] = useState("");
  const [quoteImages, setQuoteImages] = useState<ClientImageAttachment[]>([]);

  // History
  const [history, setHistory] = useState<SavedAudit[]>([]);
  const [historyLoadingId, setHistoryLoadingId] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // Agent
  const [running, setRunning] = useState(false);
  const [auditId, setAuditId] = useState<string | null>(null);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [questions, setQuestions] = useState<AgentQuestion[]>([]);
  const [report, setReport] = useState<AuditReport | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  /** A roof video scan replaces earlier photo-estimated obstacles and feeds the next audit run. */
  /** Set when the audit's roof step sent the user to record a video: come back there when done. */
  const roofFromWizardRef = useRef(false);
  const onRoofScan = useCallback((r: RoofScanResult | null) => {
    setRoofScan(r);
    if (!r) return;
    setObstacles((prev) => [...prev.filter((o) => !o.id.startsWith("photo-")), ...r.obstacles]);
    if (roofFromWizardRef.current) {
      roofFromWizardRef.current = false;
      setTab("home"); // back to the roof step, where "Run audit" is
    }
  }, []);

  const stepIdx = STEPS.indexOf(step);
  const go = (s: Step) => {
    setTab("home");
    setStep(s);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const next = () => go(STEPS[Math.min(STEPS.length - 1, stepIdx + 1)]);
  const back = () => go(STEPS[Math.max(0, stepIdx - 1)]);

  const switchTab = (nextTab: AppTab) => {
    setTab(nextTab);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  useEffect(() => {
    // Demo reset: open the app with ?reset=1 to forget everything this device remembers
    // (language, tour, recent audits, parts, auto-check, map cache) and start from the splash.
    try {
      if (new URLSearchParams(window.location.search).get("reset") === "1") {
        for (const store of [window.localStorage, window.sessionStorage]) {
          for (const k of Object.keys(store)) if (k.startsWith("suraj.") || k.startsWith("solarai")) store.removeItem(k);
        }
        window.location.replace(window.location.pathname);
        return;
      }
    } catch {
      /* storage blocked — nothing to clear */
    }
    const id = requestAnimationFrame(() => {
      const saved = onboardingStore.savedLang();
      if (saved) setLangState(saved);
      setOnboard(!saved ? "lang" : onboardingStore.tourDone() ? "done" : "tour");
      setHistory(readHistory());
    });
    return () => cancelAnimationFrame(id);
  }, []);
  const finishTour = useCallback(() => {
    onboardingStore.markTourDone();
    setOnboard("done");
  }, []);
  function replayTour() {
    go("welcome");
    setOnboard("tour");
  }

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = "ltr";
  }, [lang]);

  useEffect(() => {
    let active = true;
    fetch("/api/health")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { defaultProvider?: string } | null) => {
        if (!active || !d?.defaultProvider) return;
        if (d.defaultProvider === "anthropic" || d.defaultProvider === "gemini") {
          setProvider(d.defaultProvider);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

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

  const hasFixRef = useRef(false);
  const [locSource, setLocSource] = useState<"gps" | "city">("gps");

  const handlePosition = useCallback(
    (pos: GeolocationPosition) => {
      hasFixRef.current = true;
      setLocSource("gps");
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
      } else if (!hasFixRef.current) {
        // Timeouts / no signal after we already have a fix are just tracking hiccups — keep the fix.
        setGpsState("unavailable");
        setGpsError(
          err.code === 3
            ? "Couldn't get a GPS fix in time. Try again near a window, or pick your city below."
            : "Your device couldn't find its location. On a Mac, turn on Location Services for your browser (System Settings → Privacy & Security), or pick your city below.",
        );
      }
    },
    [stopWatching],
  );

  /** Pick a city when GPS can't be had (desktop without location, http on a phone, …). */
  const pickCity = useCallback((c: { name: string; lat: number; lng: number }) => {
    setLocation({ lat: c.lat, lng: c.lng, accuracyM: 15000 });
    setCity(c.name);
    setRegionLabel(`${c.name}, Pakistan`);
    setLocSource("city");
    setGpsError(null);
    setLastFixAt(Date.now());
    setPanelTiltDeg(recommendedPanelTiltDeg(c.lat));
  }, []);

  const startTracking = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setPermState("unsupported");
      setGpsError("Geolocation is not supported by this browser.");
      return;
    }
    if (typeof window !== "undefined" && !window.isSecureContext) {
      // Browsers only give GPS to https:// or localhost pages (e.g. not http://192.168.x.x on a phone).
      setPermState("unsupported");
      setGpsError("Location needs a secure (https) link. Open the app over https or on localhost, or pick your city below.");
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

    // Precise GPS first; laptops and indoor phones often can't, so fall back to Wi-Fi / network location.
    navigator.geolocation.getCurrentPosition(
      handlePosition,
      (err) => {
        if (err.code === 1) return handleGeoError(err);
        navigator.geolocation.getCurrentPosition(handlePosition, handleGeoError, {
          enableHighAccuracy: false,
          timeout: 15000,
          maximumAge: 10 * 60 * 1000,
        });
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    );

    if (watchIdRef.current === null) {
      // No timeout: a stationary device may not report again, which is fine.
      watchIdRef.current = navigator.geolocation.watchPosition(handlePosition, handleGeoError, {
        enableHighAccuracy: true,
        maximumAge: 60000,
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

  async function addRoofShot(dir: RoofDir, files: FileList | null) {
    const f = files?.[0];
    if (!f) return;
    try {
      const shot = await compressImageFile(f, `roof:${dir}`);
      setRoofShots((r) => ({ ...r, [dir]: shot }));
    } catch {
      /* undecodable image — ignore */
    }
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
          setAuditId(ev.report.id);
          setReport(ev.report);
          setQuestions([]);
          setHistory(saveToHistory(ev.report));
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
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (apiKey.trim()) {
      h["x-ai-provider"] = provider;
      h["x-ai-key"] = apiKey.trim();
    }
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

    const quickBill =
      (billUnits !== undefined && billUnits > 0) ||
      (billSanctionedKw !== undefined && billSanctionedKw > 0) ||
      billPhase !== undefined
        ? {
            ...(billUnits !== undefined && billUnits > 0 ? { currentUnits: billUnits } : {}),
            ...(billSanctionedKw !== undefined && billSanctionedKw > 0 ? { sanctionedLoadKw: billSanctionedKw } : {}),
            ...(billPhase !== undefined ? { phase: billPhase } : {}),
          }
        : undefined;

    const input: AuditInput = {
      language: lang,
      billImages: billImages.map(({ mimeType, base64, label }) => ({ mimeType, base64, label })),
      applianceImages: [],
      roofImages: ROOF_DIRS.flatMap((d) => (roofShots[d] ? [{ mimeType: roofShots[d].mimeType, base64: roofShots[d].base64, label: `roof:${d}` }] : [])),
      quoteImages: quoteImages.map(({ mimeType, base64, label }) => ({ mimeType, base64, label })),
      quoteText: quoteText.trim() || undefined,
      bill: quickBill,
      site: {
        location,
        city,
        roofType,
        panelTiltDeg,
        panelAzimuthDeg,
        structureHeightM,
        loadSheddingHoursPerDay: loadShedding,
        budgetPkr,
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

  async function openSavedAudit(id: string) {
    abortRef.current?.abort();
    setHistoryLoadingId(id);
    setHistoryError(null);
    try {
      const res = await fetch(`/api/audit/${encodeURIComponent(id)}`);
      if (!res.ok) {
        if (res.status === 404) {
          const next = history.filter((x) => x.id !== id);
          setHistory(next);
          try {
            window.localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
          } catch {
            /* ignore */
          }
          setHistoryError(t(lang, "That saved audit expired on the server.", "یہ محفوظ آڈٹ سرور پر دستیاب نہیں رہا۔"));
          return;
        }
        throw new Error(`HTTP ${res.status}`);
      }
      const parsed = AuditRecord.safeParse(await res.json());
      if (!parsed.success || !parsed.data.report) {
        setHistoryError(t(lang, "That audit has no completed report yet.", "اس آڈٹ کی مکمل رپورٹ ابھی موجود نہیں۔"));
        return;
      }
      setAuditId(parsed.data.id);
      setReport(parsed.data.report);
      setEvents(parsed.data.events);
      setQuestions([]);
      setStreamError(null);
      setRunning(false);
      setHistory(saveToHistory(parsed.data.report));
      go("run");
    } catch {
      setHistoryError(t(lang, "Couldn't load that saved audit.", "محفوظ آڈٹ لوڈ نہیں ہو سکا۔"));
    } finally {
      setHistoryLoadingId(null);
    }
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

  const locationGateBlocking = tab === "home" && step !== "welcome" && !(step === "run" && report) && !location;
  const isQuestion = tab === "home" && !locationGateBlocking && stepIdx >= 1 && stepIdx <= QUESTION_STEPS;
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
          {tab === "home" && step === "run" && report && !running && (
            <button type="button" onClick={restart} className="btn-sm bg-card" aria-label="New audit">
              <RotateCcw className="h-3.5 w-3.5" />
              {t(lang, "New", "نیا")}
            </button>
          )}
          <button type="button" onClick={replayTour} className="btn-sm w-10 bg-card px-0" aria-label="Show tour" data-tour="help">
            <CircleHelp className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setLang((l) => (l === "en" ? "ur" : "en"))} className="btn-sm bg-card" aria-label="Switch language" data-tour="lang">
            {ur ? "EN" : "اردو"}
          </button>
          <button type="button" onClick={() => setProfileOpen(true)} className="btn-sm relative w-10 bg-card px-0" aria-label="Profile" data-tour="profile">
            <UserRound className="h-4 w-4" />
            {apiKey && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-green-deep" />}
          </button>
        </div>
      </header>

      {isQuestion && (
        <div className="no-print mt-2">
          <Progress value={(stepIdx - 1) / QUESTION_STEPS} label={t(lang, "Your progress", "آپ کی پیش رفت")} />
        </div>
      )}

      <main
        key={`${tab}-${locationGateBlocking ? `gate-${permState}` : step}`}
        className={`flex-1 pt-5 ${isQuestion ? "pb-44" : "pb-28"}`}
      >
        {/* ══ TAB 1: HOME / AUDIT ══ */}
        {tab === "home" && (
          <>
            {/* ── Welcome ── */}
            {step === "welcome" && (
              <section className="flex min-h-[calc(100dvh-12rem)] flex-col">
                <div className="rise flex flex-1 items-center justify-center">
                  <HouseArt className="w-full max-w-[340px]" />
                </div>
                <h1 className="rise-2 mt-4 text-[32px] font-semibold leading-[1.15] tracking-tight">
                  {t(lang, "Get the right solar for your home", "اپنے گھر کے لیے صحیح سولر")}
                </h1>
                <div className="rise-3 mt-6 space-y-3">
                  <button type="button" className="btn w-full" onClick={handleGetStarted} data-tour="start">
                    {t(lang, "Get started", "شروع کریں")} <ArrowRight className="h-4 w-4" />
                  </button>
                  {history.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void openSavedAudit(history[0].id)}
                      disabled={historyLoadingId === history[0].id}
                      className="btn-sm mx-auto flex w-fit items-center gap-2 bg-card px-4 py-2 text-xs text-ink"
                    >
                      <History className={`h-3.5 w-3.5 text-green-deep ${historyLoadingId === history[0].id ? "animate-spin" : ""}`} />
                      <span>
                        {t(lang, "Recent:", "حالیہ:")}{" "}
                        {lang === "ur" ? SCENARIO_LABELS[history[0].best].ur : SCENARIO_LABELS[history[0].best].en}
                        {history[0].capexPkr > 0 ? ` · ${pkr(history[0].capexPkr)}` : ""}
                      </span>
                      <ChevronRight className="h-3.5 w-3.5 text-muted" />
                    </button>
                  )}
                  {historyError && tab === "home" && step === "welcome" && (
                    <p className="text-center text-xs text-red-700">{historyError}</p>
                  )}
                  <div className="mx-auto flex w-fit items-center justify-center gap-2 text-xs text-muted" data-tour="gps">
                    <LocateFixed className={`h-3.5 w-3.5 ${location ? "text-green-deep" : ""}`} />
                    {location
                      ? t(
                          lang,
                          `Live GPS: ${regionLabel ?? `${location.lat.toFixed(4)}, ${location.lng.toFixed(4)}`}`,
                          `لائیو مقام: ${regionLabel ?? `${location.lat.toFixed(4)}, ${location.lng.toFixed(4)}`}`,
                        )
                      : permState === "denied"
                        ? t(lang, "Location permission required", "لوکیشن کی اجازت درکار ہے")
                        : t(lang, "Live GPS, sun data & market prices", "لائیو جی پی ایس، دھوپ اور مارکیٹ")}
                  </div>
                </div>
              </section>
            )}

            {/* ── Mandatory Allow Location Gate ── */}
            {locationGateBlocking && (
              <LocationGateScreen
                onPickCity={pickCity}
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
              <StepBody title={(locSource === "city" ? t(lang, "Your location", "آپ کا مقام") : t(lang, "Live location tracked", "آپ کا لائیو مقام"))} art={<StreetArt className="h-32" />}>
                <div className="card space-y-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-green-soft text-green-deep">
                      <MapPin className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-green-soft px-2.5 py-0.5 text-[11px] font-semibold text-green-deep">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-deep" />
                        {locSource === "city" ? t(lang, "City centre", "شہر کا مرکز") : gpsState === "busy" ? t(lang, "Updating GPS…", "اپڈیٹ ہو رہا ہے…") : t(lang, "Tracking live", "لائیو ٹریکنگ")}
                      </span>
                      <h2 className="mt-2 truncate text-lg font-semibold text-ink">
                        {regionLabel ?? city ?? t(lang, "Detecting city…", "شہر تلاش کیا جا رہا ہے…")}
                      </h2>
                      <p className="mt-0.5 tabular-nums text-xs text-muted">
                        {location.lat.toFixed(4)}, {location.lng.toFixed(4)}
                        {location.accuracyM !== undefined ? ` · ±${location.accuracyM} m` : ""}
                        {lastFixAt ? ` · ${new Date(lastFixAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-2xl bg-soft px-3 py-2.5">
                      <div className="text-muted">{t(lang, "Panel tilt", "پینل جھکاؤ")}</div>
                      <div className="mt-0.5 text-sm font-semibold tabular-nums text-ink">{panelTiltDeg}°</div>
                    </div>
                    <div className="rounded-2xl bg-soft px-3 py-2.5">
                      <div className="text-muted">{t(lang, "Market area", "مارکیٹ علاقہ")}</div>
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
              <StepBody title={t(lang, "Snap your electricity bill", "اپنے بجلی کے بل کی تصویر لیں")} art={<BillArt className="h-36" />}>
                <PhotoPicker
                  images={billImages}
                  max={3}
                  onAdd={(f) => addImages(f, "Electricity bill", billImages, setBillImages, 3)}
                  onRemove={(id) => setBillImages((b) => b.filter((x) => x.id !== id))}
                  label={t(lang, "Add bill photo", "بل کی تصویر")}
                  icon={<Camera className="h-6 w-6" />}
                />

                <div className="card mt-3 space-y-3">
                  <div className="text-xs font-medium text-muted">
                    {t(lang, "Or enter bill details (optional)", "یا بل کی تفصیل لکھیں (اختیاری)")}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1 text-[11px] text-muted">
                      <span>{t(lang, "Monthly units (kWh)", "ماہانہ یونٹس")}</span>
                      <input
                        type="number"
                        min={1}
                        max={20000}
                        inputMode="numeric"
                        value={billUnits ?? ""}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === "") setBillUnits(undefined);
                          else {
                            const n = Number(raw);
                            setBillUnits(Number.isFinite(n) && n > 0 ? Math.min(20000, Math.round(n)) : undefined);
                          }
                        }}
                        placeholder="e.g. 450"
                        className="field h-11 bg-soft px-3 text-sm tabular-nums text-ink"
                      />
                    </label>
                    <label className="space-y-1 text-[11px] text-muted">
                      <span>{t(lang, "Sanctioned load (kW)", "منظور شدہ لوڈ")}</span>
                      <input
                        type="number"
                        min={0.5}
                        max={500}
                        step={0.5}
                        inputMode="decimal"
                        value={billSanctionedKw ?? ""}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === "") setBillSanctionedKw(undefined);
                          else {
                            const n = Number(raw);
                            setBillSanctionedKw(Number.isFinite(n) && n > 0 ? Math.min(500, n) : undefined);
                          }
                        }}
                        placeholder="e.g. 5"
                        className="field h-11 bg-soft px-3 text-sm tabular-nums text-ink"
                      />
                    </label>
                  </div>
                  <div className="flex gap-2">
                    {(
                      [
                        ["single", t(lang, "1-Phase", "سنگل فیز")],
                        ["three", t(lang, "3-Phase", "تھری فیز")],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setBillPhase((p) => (p === value ? undefined : value))}
                        className={`btn-sm h-10 flex-1 ${billPhase === value ? "bg-green text-ink" : "bg-soft text-muted"}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </StepBody>
            )}

            {/* ── Budget ── */}
            {!locationGateBlocking && step === "budget" && (
              <StepBody title={t(lang, "What's your solar budget?", "آپ کا سولر بجٹ کتنا ہے؟")}>
                <div className="grid grid-cols-2 gap-3">
                  {BUDGET_PRESETS.map((p) => (
                    <Tile key={p.value} on={budgetPkr === p.value} onClick={() => setBudgetPkr(p.value)} className="py-5">
                      <span className="text-[15px] font-semibold text-ink">{lang === "ur" ? p.ur : p.en}</span>
                      <span className="text-[11px] font-normal text-muted">{lang === "ur" ? p.hintUr : p.hintEn}</span>
                    </Tile>
                  ))}
                </div>

                <div className="card mt-3 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 font-medium text-muted">
                      <Wallet className="h-3.5 w-3.5 text-green-deep" />
                      {t(lang, "Custom budget (PKR)", "اپنا بجٹ لکھیں (روپے)")}
                    </span>
                    {budgetPkr !== undefined && (
                      <span className="font-semibold text-green-deep">{pkr(budgetPkr)}</span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={0}
                      max={100_000_000}
                      step={50_000}
                      inputMode="numeric"
                      value={budgetPkr ?? ""}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === "") setBudgetPkr(undefined);
                        else setBudgetPkr(Math.max(0, Math.min(100_000_000, Number(raw))));
                      }}
                      placeholder={t(lang, "e.g. 600000", "مثلاً 600000")}
                      className="field h-12 bg-soft px-4 text-sm tabular-nums"
                      aria-label="Budget in PKR"
                    />
                    <button
                      type="button"
                      onClick={() => setBudgetPkr(undefined)}
                      className={`btn-sm h-12 shrink-0 px-4 ${budgetPkr === undefined ? "bg-green text-ink" : "bg-soft"}`}
                    >
                      {t(lang, "No limit", "کوئی حد نہیں")}
                    </button>
                  </div>
                </div>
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
              <StepBody title={t(lang, "Show us your roof", "اپنی چھت دکھائیں")}>
                <p className="-mt-3 mb-4 text-sm text-muted">
                  {t(lang, "Stand in the middle. One photo each way.", "چھت کے بیچ میں کھڑے ہو کر ہر طرف ایک تصویر لیں۔")}
                </p>
                <div className="grid grid-cols-3 gap-3">
                  {(
                    [
                      ["E", <Sunrise key="e" className="h-6 w-6" />, t(lang, "Sunrise side", "طلوع کی طرف")],
                      ["S", <Sun key="s" className="h-6 w-6" />, t(lang, "Midday sun", "دوپہر کی دھوپ")],
                      ["W", <Sunset key="w" className="h-6 w-6" />, t(lang, "Sunset side", "غروب کی طرف")],
                    ] as const
                  ).map(([dir, icon, label]) => (
                    <RoofShot
                      key={dir}
                      shot={roofShots[dir]}
                      icon={icon}
                      label={label}
                      onPick={(f) => addRoofShot(dir, f)}
                      onRemove={() => setRoofShots((r) => ({ ...r, [dir]: undefined }))}
                    />
                  ))}
                </div>
                <p className="mt-3 flex items-center gap-2 px-1 text-xs text-muted">
                  <Zap className="h-3.5 w-3.5 shrink-0 text-green-deep" />
                  {t(lang, "AI spots walls, tanks and trees that cast shade.", "اے آئی دیواریں، ٹینک اور درخت خود پہچانے گا۔")}
                </p>
                <div className="mt-4 flex gap-2">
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
                <button
                  type="button"
                  onClick={() => {
                    roofFromWizardRef.current = true;
                    switchTab("roof");
                  }}
                  className="mx-auto mt-4 flex items-center gap-1.5 text-xs font-medium text-muted underline-offset-4 hover:underline">
                  <Video className="h-3.5 w-3.5" />
                  {roofScan
                    ? t(lang, `Roof video scanned · ${roofScan.obstacles.length} found`, `چھت کی ویڈیو اسکین · ${roofScan.obstacles.length}`)
                    : t(lang, "Or record a roof video", "یا چھت کی ویڈیو بنائیں")}
                </button>
              </StepBody>
            )}

            {/* ── Run / Result ── */}
            {!locationGateBlocking && step === "run" &&
              (report && !running && questions.length === 0 ? (
                <ReportView
                  report={report}
                  lang={lang}
                  onShare={auditId ? share : undefined}
                  onOpenMarket={() => switchTab("market")}
                />
              ) : (
                <AgentRun events={events} running={running} questions={questions} error={streamError} lang={lang} onAnswer={resume} onRetry={() => runAudit()} />
              ))}
          </>
        )}

        {/* ══ TAB 2: MARKET — kept mounted so the 3-hourly auto-check keeps running on other tabs ══ */}
        <div className={tab === "market" ? "" : "hidden"}>
          <MarketTab
            lang={lang}
            city={city}
            report={report}
            provider={provider}
            apiKey={apiKey}
            quoteText={quoteText}
            onQuoteTextChange={setQuoteText}
            quoteImages={quoteImages}
            onQuoteImagesChange={setQuoteImages}
            onImprovements={setMarketImprovements}
          />
        </div>

        {/* ══ TAB 3: ROOF & SUN — video only, the AI estimates everything ══ */}
        {tab === "roof" && (
          <section className="space-y-3">
            <h1 className="text-[22px] font-semibold leading-tight">{t(lang, "Roof & sun", "چھت اور دھوپ")}</h1>
            {!roofScan ? (
              <RoofScanner lang={lang} location={location} provider={provider} apiKey={apiKey} onResult={onRoofScan} />
            ) : (
              <>
                <div className="card flex items-center justify-between gap-2 p-3.5">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold">
                      {roofScan.shade === "clear"
                        ? t(lang, "Sun all day", "سارا دن دھوپ")
                        : roofScan.shade === "some"
                          ? t(lang, "Some shade", "کچھ سایہ")
                          : t(lang, "Heavy shade", "زیادہ سایہ")}
                    </div>
                    <div className="text-xs text-muted">
                      {t(lang, `Panels face south · tilt ${roofScan.recommended.tiltDeg}°`, `پینل جنوب کی طرف · جھکاؤ ${roofScan.recommended.tiltDeg}°`)}
                    </div>
                  </div>
                  <button type="button" onClick={() => setRoofScan(null)} className="btn-sm bg-soft">
                    <RotateCcw className="h-3.5 w-3.5" /> {t(lang, "Rescan", "دوبارہ")}
                  </button>
                </div>
                <div className="card p-3">
                  <RoofDiagram result={roofScan} lang={lang} />
                </div>
                {/* Next step: feed the scan into the audit (new run, or re-run with the roof). */}
                <button
                  type="button"
                  disabled={running}
                  onClick={() => (report ? void runAudit() : go(step === "welcome" || step === "run" ? "roof" : step))}
                  className="btn w-full"
                >
                  <Zap className="h-4 w-4" />
                  {report ? t(lang, "Update audit with this roof", "اس چھت کے ساتھ آڈٹ اپڈیٹ کریں") : t(lang, "Use in audit", "آڈٹ میں شامل کریں")}
                </button>
                {roofScan.obstacles.length > 0 && (
                  <ul className="space-y-1.5">
                    {roofScan.obstacles.slice(0, 3).map((o) => (
                      <li key={o.id} className="flex items-center justify-between rounded-2xl bg-card px-3.5 py-2.5 text-xs">
                        <span className="truncate font-medium">{o.label}</span>
                        <span className="shrink-0 text-muted">
                          {o.heightRangeM[0]}–{o.heightRangeM[1]} m · {Math.round(o.distanceM)} m
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
        )}

        {/* ══ TAB 5: SOLAR & ELECTRICAL SHOPS MAP ══ */}
        {tab === "map" && <MapTab lang={lang} location={location} city={city} />}

        {/* ══ TAB 4: INSTALLER ══ */}
        {tab === "installer" && (
          <InstallerTab
            lang={lang}
            location={location}
            report={report}
            provider={provider}
            apiKey={apiKey}
            roofScan={roofScan}
            onRoofScan={onRoofScan}
            city={city}
          />
        )}
      </main>

      {/* Wizard Next/Back action bar positioned cleanly above the 4-icon BottomNav */}
      {isQuestion && (
        <div className="no-print fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex justify-center pointer-events-none">
          <div className="pointer-events-auto flex w-full max-w-[480px] items-center gap-3 px-4 py-2">
            <Dots count={QUESTION_STEPS} active={stepIdx - 1} />
            <div className="flex-1" />
            <button type="button" onClick={back} className="btn-round shadow-sm" aria-label="Back">
              <ArrowLeft className="h-5 w-5" />
            </button>
            {step === "roof" ? (
              <button type="button" onClick={() => runAudit()} className="btn shadow-sm">
                <Zap className="h-4 w-4" /> {t(lang, "Run audit", "آڈٹ کریں")}
              </button>
            ) : (
              <button type="button" onClick={next} className="btn px-9 shadow-sm">
                {t(lang, "Next", "اگلا")}
              </button>
            )}
          </div>
        </div>
      )}

      {/* 4-Icon Bottom Navigation Bar */}
      <BottomNav tab={tab} onChange={switchTab} lang={lang} hasLiveMarket={marketImprovements > 0} />

      {splash && <Splash />}
      {!splash && onboard === "lang" && (
        <LanguagePicker
          onPick={(l) => {
            setLang(l);
            setOnboard(onboardingStore.tourDone() ? "done" : "tour");
          }}
        />
      )}
      {!splash && onboard === "tour" && tab === "home" && step === "welcome" && (
        <Tour steps={WELCOME_TOUR} lang={lang} onDone={finishTour} />
      )}

      <Sheet open={profileOpen} onClose={() => setProfileOpen(false)} title={t(lang, "Profile", "پروفائل")}>
        <div className="space-y-3">

            {/* Live GPS */}
            <div className="card space-y-3">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <MapPin className="h-4 w-4 text-green-deep" />
                  {t(lang, "Live location", "لائیو مقام")}
                </span>
                <button
                  type="button"
                  onClick={() => void startTracking()}
                  disabled={gpsState === "busy"}
                  className="btn-sm bg-soft"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${gpsState === "busy" ? "animate-spin" : ""}`} />
                  {location ? t(lang, "Refresh", "اپڈیٹ") : t(lang, "Allow", "اجازت دیں")}
                </button>
              </div>
              <p className="text-xs text-muted">
                {location
                  ? `${regionLabel ?? city ?? `${location.lat.toFixed(4)}, ${location.lng.toFixed(4)}`}${location.accuracyM ? ` · ±${location.accuracyM} m` : ""}`
                  : t(lang, "Allow GPS for live sun hours and city listings.", "لائیو دھوپ اور مقامی قیمتوں کے لیے GPS آن کریں۔")}
              </p>
            </div>

            {/* Budget */}
            <div className="card space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2 font-semibold">
                  <Wallet className="h-4 w-4 text-green-deep" />
                  {t(lang, "Solar budget", "سولر بجٹ")}
                </span>
                <span className="text-xs font-semibold text-green-deep">
                  {budgetPkr !== undefined ? pkr(budgetPkr) : t(lang, "No limit", "کوئی حد نہیں")}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {BUDGET_PRESETS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => setBudgetPkr(p.value)}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                      budgetPkr === p.value ? "bg-green text-ink" : "bg-soft text-muted"
                    }`}
                  >
                    {lang === "ur" ? p.ur : p.en}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setBudgetPkr(undefined)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    budgetPkr === undefined ? "bg-green text-ink" : "bg-soft text-muted"
                  }`}
                >
                  {t(lang, "No limit", "کوئی حد نہیں")}
                </button>
              </div>
            </div>

            {/* Language & AI Key & Tour */}
            <div className="card space-y-2.5">
              <button
                type="button"
                onClick={() => setLang((l) => (l === "en" ? "ur" : "en"))}
                className="flex w-full items-center justify-between rounded-2xl bg-soft px-4 py-3 text-sm font-medium"
              >
                <span className="flex items-center gap-2">
                  <Globe className="h-4 w-4 text-green-deep" />
                  {t(lang, "Language", "زبان")}
                </span>
                <span className="text-xs font-semibold text-green-deep">{ur ? "اردو" : "English"}</span>
              </button>

              <button
                type="button"
                onClick={() => setByokOpen(true)}
                className="flex w-full items-center justify-between rounded-2xl bg-soft px-4 py-3 text-sm font-medium"
              >
                <span className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-green-deep" />
                  {t(lang, "AI provider & key", "اے آئی سیٹنگز")}
                </span>
                <span className="text-xs font-semibold text-muted capitalize">
                  {provider} {apiKey ? "· Custom" : ""}
                </span>
              </button>

              <button
                type="button"
                onClick={replayTour}
                className="flex w-full items-center justify-between rounded-2xl bg-soft px-4 py-3 text-sm font-medium"
              >
                <span className="flex items-center gap-2">
                  <CircleHelp className="h-4 w-4 text-green-deep" />
                  {t(lang, "Replay quick tour", "تعارف دوبارہ دیکھیں")}
                </span>
                <ArrowRight className="h-4 w-4 text-muted" />
              </button>
            </div>

            {/* Recent audits */}
            {history.length > 0 && (
              <div className="card space-y-2.5">
                <div className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2 font-semibold">
                    <History className="h-4 w-4 text-green-deep" />
                    {t(lang, "Recent audits", "حالیہ آڈٹس")}
                  </span>
                  <span className="text-xs text-muted">{history.length}</span>
                </div>
                {historyError && profileOpen && (
                  <p className="text-xs text-red-700">{historyError}</p>
                )}
                <div className="space-y-2">
                  {history.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void openSavedAudit(item.id)}
                      disabled={historyLoadingId === item.id}
                      className="flex w-full items-center justify-between rounded-2xl bg-soft px-3.5 py-2.5 text-left transition hover:bg-soft/80"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-ink">
                          {lang === "ur" ? SCENARIO_LABELS[item.best].ur : SCENARIO_LABELS[item.best].en}
                          {item.pvKw ? ` · ${item.pvKw} kW` : ""}
                        </div>
                        <div className="truncate text-[11px] text-muted">
                          {item.capexPkr > 0 ? pkr(item.capexPkr) : "—"}
                          {item.city ? ` · ${item.city}` : ""}
                          {" · "}
                          {new Date(item.createdAt).toLocaleDateString()}
                        </div>
                      </div>
                      {historyLoadingId === item.id ? (
                        <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-green-deep" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
      </Sheet>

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

function LocationGateScreen({
  lang,
  permState,
  gpsState,
  gpsError,
  onAllow,
  onBack,
  onPickCity,
}: {
  onPickCity: (c: { name: string; lat: number; lng: number }) => void;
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
    <section className="rise flex min-h-[calc(100dvh-13rem)] flex-col justify-center">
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
          <h1 className="text-[24px] font-semibold leading-tight tracking-tight text-ink">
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
                  "Allow location in browser settings to fetch real sunlight hours and local FB, Daraz & OLX prices.",
                  "دھوپ اور مقامی فیس بک، دراز اور او ایل ایکس قیمتوں کے لیے براؤزر میں لوکیشن آن کریں۔",
                )
              : t(
                  lang,
                  "Solar AI uses live GPS for real NASA sun hours, tilt, and local marketplace prices.",
                  "سولر اے آئی اصل ناسا دھوپ اور مقامی مارکیٹ قیمتوں کے لیے لائیو GPS استعمال کرتا ہے۔",
                )}
          </p>
        </div>

        {(denied || gpsError) && (
          <div className="rounded-2xl bg-soft p-3.5 text-left text-xs text-ink space-y-1">
            {denied && (
              <ol className="list-decimal space-y-1 pl-4 text-muted">
                <li>{t(lang, "Open site settings in your address bar.", "ایڈریس بار میں سائٹ سیٹنگز کھولیں۔")}</li>
                <li>{t(lang, "Set Location to Allow.", "Location کو Allow پر سیٹ کریں۔")}</li>
                <li>{t(lang, "Tap Check again below.", "نیچے دوبارہ چیک کریں۔")}</li>
              </ol>
            )}
            {gpsError && <div className="text-red-700">{gpsError}</div>}
          </div>
        )}

        <div className="space-y-2 pt-1">
          {!unsupported && (
            <button type="button" onClick={onAllow} disabled={busy} className="btn w-full">
              <LocateFixed className="h-4 w-4" />
              {busy
                ? t(lang, "Waiting for GPS…", "انتظار کریں…")
                : denied || gpsState === "unavailable"
                  ? t(lang, "Check again", "دوبارہ چیک کریں")
                  : t(lang, "Allow location", "لوکیشن کی اجازت دیں")}
            </button>
          )}
          <button type="button" onClick={onBack} className="btn-sm w-full justify-center bg-soft py-2.5 text-muted">
            <ArrowLeft className="h-3.5 w-3.5" /> {t(lang, "Back", "واپس")}
          </button>
        </div>

        {(denied || unsupported || gpsState === "unavailable") && (
          <div className="border-t border-line pt-4 text-left">
            <div className="label mb-2 text-center">{t(lang, "Or pick your city", "یا اپنا شہر چنیں")}</div>
            <div className="grid grid-cols-2 gap-2">
              {FALLBACK_CITIES.map((c) => (
                <button key={c.name} type="button" onClick={() => onPickCity(c)} className="btn-sm h-11 bg-soft">
                  {lang === "ur" ? c.ur : c.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/** City centres, used only when the device can't give a location. */
const FALLBACK_CITIES = [
  { name: "Lahore", ur: "لاہور", lat: 31.5204, lng: 74.3587 },
  { name: "Karachi", ur: "کراچی", lat: 24.8607, lng: 67.0011 },
  { name: "Islamabad", ur: "اسلام آباد", lat: 33.6844, lng: 73.0479 },
  { name: "Rawalpindi", ur: "راولپنڈی", lat: 33.5651, lng: 73.0169 },
  { name: "Faisalabad", ur: "فیصل آباد", lat: 31.4504, lng: 73.135 },
  { name: "Multan", ur: "ملتان", lat: 30.1575, lng: 71.5249 },
  { name: "Peshawar", ur: "پشاور", lat: 34.0151, lng: 71.5249 },
  { name: "Quetta", ur: "کوئٹہ", lat: 30.1798, lng: 66.975 },
];

function StepBody({ title, art, children }: { title: string; art?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section>
      <h1 className="rise text-[26px] font-medium leading-snug tracking-tight">{title}</h1>
      {art && <div className="rise-2 my-5 flex justify-center">{art}</div>}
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

function RoofShot({ shot, icon, label, onPick, onRemove }: { shot?: ClientImageAttachment; icon: React.ReactNode; label: string; onPick: (f: FileList | null) => void; onRemove: () => void }) {
  if (shot) {
    return (
      <div className="relative">
        <Image src={shot.previewUrl} alt={label} width={160} height={200} unoptimized className="aspect-[4/5] w-full rounded-[24px] object-cover" />
        <span className="absolute inset-x-2 bottom-2 truncate rounded-full bg-card/90 px-2 py-1 text-center text-[11px] font-medium">{label}</span>
        <button type="button" onClick={onRemove} aria-label="Remove photo" className="absolute -right-1.5 -top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-ink text-white">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }
  return (
    <label className="tile aspect-[4/5] cursor-pointer border-2 border-dashed border-line px-2 text-[12px] leading-tight text-ink">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-green-soft text-green-deep">{icon}</span>
      {label}
      <Camera className="h-4 w-4 text-muted" />
      <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => onPick(e.target.files)} />
    </label>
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
