"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, BellOff, ChevronDown, ExternalLink, FileSearch, Loader2, MapPin, Search, X } from "lucide-react";
import pricesRaw from "@data/prices-snapshot.json";
import type { AiProvider, AuditReport, Language, MarketListing, MarketLookupResult } from "@/contracts";
import type { ClientImageAttachment } from "./imageUtils";
import { QuoteAuditorPanel, isAllowedListingUrl } from "./QuoteAuditorPanel";
import { bestOffer, partsFromReport, partsStore, watchStore, type Part, type PartState, type WatchSettings } from "./parts";
import { Sheet, pkr, t } from "./ui/kit";

interface MarketTabProps {
  lang: Language;
  city?: string;
  report: AuditReport | null;
  provider: AiProvider;
  apiKey: string;
  quoteText: string;
  onQuoteTextChange: (s: string) => void;
  quoteImages: ClientImageAttachment[];
  onQuoteImagesChange: (i: ClientImageAttachment[]) => void;
  /** Number of parts with a better offer waiting for the user to accept. */
  onImprovements?: (count: number) => void;
}

/** Shown before any audit exists. */
const DEFAULT_PARTS: Part[] = [
  { id: "panel", en: "585W solar panel", ur: "585 واٹ سولر پینل", qty: 1, query: "585W solar panel", category: "panel_new_tier1" },
  { id: "inverter", en: "6 kW hybrid inverter", ur: "6 کلوواٹ ہائبرڈ انورٹر", qty: 1, query: "6kW hybrid inverter", category: "inverter_hybrid" },
  { id: "battery", en: "5 kWh lithium battery", ur: "5 کلوواٹ آور لیتھیم بیٹری", qty: 1, query: "5kWh lithium battery", category: "battery_lithium" },
  { id: "tubular", en: "Tubular battery 200Ah", ur: "ٹیوبلر بیٹری 200Ah", qty: 1, query: "tubular battery 200Ah", category: "battery_tubular" },
  { id: "structure", en: "Panel stand (L2)", ur: "پینل اسٹینڈ (L2)", qty: 1, query: "solar panel stand L2 structure", category: "structure_elevated" },
];

const SOURCE: Record<MarketListing["source"], { label: string; cls: string }> = {
  fb_marketplace: { label: "FB", cls: "bg-blue-50 text-blue-700" },
  fb_marketplace_paste: { label: "FB", cls: "bg-blue-50 text-blue-700" },
  olx: { label: "OLX", cls: "bg-emerald-50 text-emerald-700" },
  daraz: { label: "Daraz", cls: "bg-orange-50 text-orange-700" },
  store: { label: "Store", cls: "bg-soft text-ink" },
  manual: { label: "—", cls: "bg-soft text-ink" },
};

const UNIT: Record<string, string> = { per_watt: "/W", per_kw: "/kW", per_kwh: "/kWh", per_unit: "", per_metre: "/m", per_job: "/job" };
const SNAPSHOT_AS_OF = (pricesRaw as { asOf?: string }).asOf ?? "";

/** Same ordering as parts.bestOffer: per-item price, quality tier wins near-ties, used costs more. */
const score = (l: MarketListing) => (l.unitPricePkr ?? l.pricePkr ?? Infinity) * (1 - 0.05 * (l.qualityTier ?? 0)) * (l.condition === "used" ? 1.15 : 1);

async function fetchMarket(query: string, category: string | undefined, city: string | undefined, signal?: AbortSignal): Promise<MarketLookupResult> {
  const p = new URLSearchParams({ q: query });
  if (category) p.set("category", category);
  if (city?.trim()) p.set("city", city.trim());
  const res = await fetch(`/api/market?${p.toString()}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as MarketLookupResult;
}

function ago(iso: string | undefined, lang: Language): string {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (mins < 1) return t(lang, "just now", "ابھی");
  if (mins < 60) return t(lang, `${mins}m ago`, `${mins} منٹ پہلے`);
  const h = Math.round(mins / 60);
  return t(lang, `${h}h ago`, `${h} گھنٹے پہلے`);
}

export function MarketTab({ lang, city, report, provider, apiKey, quoteText, onQuoteTextChange, quoteImages, onQuoteImagesChange, onImprovements }: MarketTabProps) {
  const parts = useMemo(() => {
    const p = partsFromReport(report);
    return p.length ? p : DEFAULT_PARTS;
  }, [report]);

  const [states, setStates] = useState<Record<string, PartState>>({});
  const [watch, setWatch] = useState<WatchSettings>({ enabled: false });
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<{ query: string; part?: Part } | null>(null);
  const [result, setResult] = useState<MarketLookupResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [checking, setChecking] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const runningRef = useRef(false);

  const improvedCount = parts.filter((p) => states[p.id]?.improved).length;
  useEffect(() => {
    onImprovements?.(improvedCount);
  }, [improvedCount, onImprovements]);

  // Load stored state; seed parts with the agent's own market results from the audit.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const stored = partsStore.load();
      for (const p of parts) {
        if (stored[p.id]) continue;
        const m = report?.market?.find((r) => r.query.toLowerCase() === p.query.toLowerCase());
        const offer = m ? bestOffer(m) : null;
        if (offer) stored[p.id] = partsStore.record(p.id, offer);
      }
      setStates(stored);
      setWatch(watchStore.load());
    });
    return () => cancelAnimationFrame(id);
  }, [parts, report]);

  const search = useCallback(
    async (q: string, part?: Part) => {
      const text = q.trim();
      if (!text) return;
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      setActive({ query: text, part });
      setLoading(true);
      setError(null);
      setResult(null);
      setShowAll(false);
      try {
        const r = await fetchMarket(text, part?.category, city, ac.signal);
        setResult(r);
        if (part) {
          const offer = bestOffer(r);
          if (offer) {
            const next = partsStore.record(part.id, offer);
            setStates((s) => ({ ...s, [part.id]: next }));
          }
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError(t(lang, "Couldn't reach the market. Try again.", "مارکیٹ سے رابطہ نہیں ہو سکا۔ دوبارہ کوشش کریں۔"));
      } finally {
        if (abortRef.current === ac) setLoading(false);
      }
    },
    [city, lang],
  );

  /**
   * Auto-check: re-search every part and flag better offers. Runs while the app is open (checked
   * every 5 min) or on the next open once 3 h have passed — there is no background push service.
   */
  const runAll = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setChecking(true);
    const before = partsStore.load();
    let newlyImproved = 0;
    try {
      for (const p of parts) {
        try {
          const r = await fetchMarket(p.query, p.category, city);
          const offer = bestOffer(r);
          if (!offer) continue;
          const next = partsStore.record(p.id, offer);
          if (next.improved && !(before[p.id]?.improved && before[p.id]?.latest?.unitPricePkr === offer.unitPricePkr)) newlyImproved++;
        } catch {
          /* one failed part doesn't stop the run */
        }
      }
      const w = { ...watchStore.load(), lastRunAt: new Date().toISOString() };
      watchStore.save(w);
      setWatch(w);
      setStates(partsStore.load());
      if (newlyImproved > 0 && typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          new Notification(t(lang, "Better solar prices found", "بہتر سولر ریٹ ملے"), {
            body: t(lang, `${newlyImproved} item(s) cheaper or better quality. Open Market to accept.`, `${newlyImproved} چیزیں سستی یا بہتر ملیں۔ مارکیٹ کھولیں۔`),
            tag: "solarai-market",
          });
        } catch {
          /* some mobile browsers only allow notifications from a service worker */
        }
      }
    } finally {
      runningRef.current = false;
      setChecking(false);
    }
  }, [parts, city, lang]);

  useEffect(() => {
    const tick = () => {
      if (watchStore.isDue(watchStore.load())) void runAll();
    };
    const first = setTimeout(tick, 1500);
    const every = setInterval(tick, 5 * 60 * 1000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [runAll]);

  async function toggleWatch() {
    const enabled = !watch.enabled;
    if (enabled && typeof Notification !== "undefined" && Notification.permission === "default") {
      try {
        await Notification.requestPermission();
      } catch {
        /* ignore */
      }
    }
    const w = { ...watchStore.load(), enabled };
    watchStore.save(w);
    setWatch(w);
    if (enabled && watchStore.isDue(w)) void runAll();
  }

  function accept(id: string) {
    const next = partsStore.accept(id);
    if (next) setStates((s) => ({ ...s, [id]: next }));
  }

  const listings = useMemo(() => (result ? [...result.listings].filter((l) => (l.unitPricePkr ?? l.pricePkr ?? 0) > 0).sort((a, b) => score(a) - score(b)) : []), [result]);
  const shown = showAll ? listings : listings.slice(0, 3);
  const snap = result?.snapshot;

  return (
    <section className="space-y-3">
      {/* Title row */}
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-[22px] font-semibold leading-tight">{t(lang, "Market", "مارکیٹ")}</h1>
        <button type="button" onClick={() => setQuoteOpen(true)} className="btn-sm bg-card">
          <FileSearch className="h-3.5 w-3.5" /> {t(lang, "Check a quote", "کوٹیشن چیک")}
        </button>
      </div>

      {/* Search */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void search(query);
        }}
        className="flex gap-2"
      >
        <label className="relative flex-1">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(lang, "Panel, inverter, battery…", "پینل، انورٹر، بیٹری…")}
            className="field h-12 pl-10 text-sm"
            aria-label={t(lang, "Search market", "مارکیٹ تلاش")}
            enterKeyHint="search"
          />
        </label>
        <button type="submit" className="btn h-12 px-5 text-sm" disabled={!query.trim() || loading}>
          {t(lang, "Search", "تلاش")}
        </button>
      </form>

      {/* Results (only after a search) */}
      {active && (
        <div className="card space-y-2 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-sm font-semibold">{active.part ? (lang === "ur" ? active.part.ur : active.part.en) : active.query}</span>
            <span className="flex shrink-0 items-center gap-1.5">
              {city && (
                <span className="chip">
                  <MapPin className="h-3 w-3" /> {city}
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  abortRef.current?.abort();
                  setActive(null);
                  setResult(null);
                  setLoading(false);
                }}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-soft"
                aria-label={t(lang, "Close results", "نتائج بند کریں")}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          </div>

          {loading && (
            <div className="space-y-1.5">
              {[0, 1, 2].map((i) => (
                <div key={i} className="shimmer h-11 rounded-2xl" />
              ))}
            </div>
          )}
          {error && <p className="text-xs text-red-700">{error}</p>}

          {!loading && result && listings.length > 0 && (
            <ul className="space-y-1.5">
              {shown.map((l, i) => (
                <ListingRow key={`${l.source}-${l.url ?? l.title}-${i}`} l={l} lang={lang} best={i === 0} />
              ))}
            </ul>
          )}
          {!loading && result && listings.length === 0 && (
            <p className="rounded-2xl bg-soft px-3 py-2.5 text-xs text-muted">
              {snap
                ? t(
                    lang,
                    `No live listings. ${SNAPSHOT_AS_OF.slice(0, 7)} range: Rs ${snap.lowPkr.toLocaleString("en-PK")}–${snap.highPkr.toLocaleString("en-PK")}${UNIT[snap.unit] ?? ""}`,
                    `لائیو اشتہار نہیں۔ ${SNAPSHOT_AS_OF.slice(0, 7)} ریٹ: ${snap.lowPkr.toLocaleString("en-PK")}–${snap.highPkr.toLocaleString("en-PK")} روپے${UNIT[snap.unit] ?? ""}`,
                  )
                : t(lang, "Nothing found.", "کچھ نہیں ملا۔")}
            </p>
          )}
          {!loading && listings.length > 3 && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="flex w-full items-center justify-center gap-1 pt-0.5 text-xs font-semibold text-green-deep">
              {showAll ? t(lang, "Show less", "کم دکھائیں") : t(lang, `Show ${listings.length - 3} more`, `مزید ${listings.length - 3}`)}
              <ChevronDown className={`h-3.5 w-3.5 transition ${showAll ? "rotate-180" : ""}`} />
            </button>
          )}
        </div>
      )}

      {/* Parts list: full list by default, compact chips while results are open */}
      {active ? (
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
          {parts.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => void search(p.query, p)}
              className={`relative shrink-0 rounded-full px-3.5 py-2 text-xs font-medium ${active.part?.id === p.id ? "bg-green text-ink" : "bg-card text-ink"}`}
            >
              {lang === "ur" ? p.ur : p.en}
              {states[p.id]?.improved && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-green-deep ring-2 ring-bg" />}
            </button>
          ))}
        </div>
      ) : (
        <div className="card divide-y divide-line p-0">
          <div className="flex items-center justify-between px-4 pb-1.5 pt-3">
            <span className="label">{report?.design ? t(lang, "Your parts list", "آپ کی پارٹس لسٹ") : t(lang, "Popular items", "عام چیزیں")}</span>
            {improvedCount > 0 && <span className="chip bg-green-soft text-green-deep">{t(lang, `${improvedCount} better`, `${improvedCount} بہتر`)}</span>}
          </div>
          {parts.map((p) => {
            const st = states[p.id];
            return (
              <div key={p.id} className="flex items-center gap-2 px-4 py-2.5">
                <button type="button" onClick={() => void search(p.query, p)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {lang === "ur" ? p.ur : p.en}
                      {p.qty > 1 && <span className="text-muted"> ×{p.qty}</span>}
                    </span>
                    {st?.accepted && <span className="block text-[11px] text-muted">{pkr(st.accepted.unitPricePkr)}</span>}
                  </span>
                  {!st?.improved && <Search className="h-4 w-4 shrink-0 text-muted" />}
                </button>
                {st?.improved && st.latest && (
                  <button type="button" onClick={() => accept(p.id)} className="shrink-0 rounded-full bg-green-soft px-2.5 py-1 text-[11px] font-semibold text-green-deep">
                    {t(lang, `${pkr(st.latest.unitPricePkr)} · Accept`, `${pkr(st.latest.unitPricePkr)} · قبول`)}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Auto-check */}
      <button type="button" onClick={() => void toggleWatch()} className="card flex w-full items-center gap-3 p-3.5 text-left" aria-pressed={watch.enabled}>
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${watch.enabled ? "bg-green text-ink" : "bg-soft text-muted"}`}>
          {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : watch.enabled ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{t(lang, "Auto-check every 3 h", "ہر 3 گھنٹے خودکار چیک")}</span>
          <span className="block text-[11px] text-muted">
            {checking
              ? t(lang, "Checking…", "چیک ہو رہا ہے…")
              : watch.lastRunAt
                ? t(lang, `Checked ${ago(watch.lastRunAt, lang)}`, `آخری چیک ${ago(watch.lastRunAt, lang)}`)
                : t(lang, "Alerts when price or quality improves", "سستا یا بہتر ملنے پر اطلاع")}
          </span>
        </span>
        <span className={`relative h-6 w-11 shrink-0 rounded-full transition ${watch.enabled ? "bg-green-deep" : "bg-[#d9dce1]"}`} aria-hidden>
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${watch.enabled ? "left-[22px]" : "left-0.5"}`} />
        </span>
      </button>

      <Sheet open={quoteOpen} onClose={() => setQuoteOpen(false)} title={t(lang, "Check a quote", "کوٹیشن چیک کریں")}>
        <QuoteAuditorPanel
          quoteOnly
          quoteText={quoteText}
          onQuoteTextChange={onQuoteTextChange}
          quoteImages={quoteImages}
          onQuoteImagesChange={onQuoteImagesChange}
          design={report?.design}
          agentMarket={report?.market}
          city={city}
          provider={provider}
          apiKey={apiKey}
          lang={lang}
        />
      </Sheet>
    </section>
  );
}

function ListingRow({ l, lang, best }: { l: MarketListing; lang: Language; best: boolean }) {
  const src = SOURCE[l.source];
  const price = l.unitPricePkr ?? l.pricePkr ?? 0;
  const href = isAllowedListingUrl(l.url) ? l.url : undefined;
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{l.title}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
          <span className={`rounded-full px-1.5 py-px text-[10px] font-semibold ${src.cls}`}>{src.label}</span>
          {l.qualityTier === 2 && <span className="rounded-full bg-green-soft px-1.5 py-px text-[10px] font-semibold text-green-deep">Tier-1</span>}
          {l.condition === "used" && <span>{t(lang, "Used", "استعمال شدہ")}</span>}
          {l.location && <span className="truncate">{l.location}</span>}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className={`block text-sm font-semibold ${best ? "text-green-deep" : ""}`}>{pkr(price)}</span>
        {(l.quantity ?? 1) > 1 && <span className="block text-[10px] text-muted">{t(lang, `each (×${l.quantity})`, `فی عدد (×${l.quantity})`)}</span>}
      </span>
      {href && <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted" />}
    </>
  );
  return (
    <li>
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className={`flex items-center gap-2.5 rounded-2xl px-3 py-2 ${best ? "bg-green-soft/60" : "bg-soft"}`}>
          {body}
        </a>
      ) : (
        <div className={`flex items-center gap-2.5 rounded-2xl px-3 py-2 ${best ? "bg-green-soft/60" : "bg-soft"}`}>{body}</div>
      )}
    </li>
  );
}
