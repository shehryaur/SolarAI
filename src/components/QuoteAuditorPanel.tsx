"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ExternalLink,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Store,
  Upload,
} from "lucide-react";
import pricesRaw from "@data/prices-snapshot.json";
import {
  PriceSnapshot,
  type AiProvider,
  type Language,
  type MarketListing,
  type MarketLookupResult,
  type PriceCategory,
  type Quote,
  type QuoteAudit,
  type SystemDesign,
} from "@/contracts";
import { auditQuote, parseQuoteTextBasic } from "@/engine/quote";
import { compressImageFile, type ClientImageAttachment } from "./imageUtils";
import { pkr, t } from "./ui/kit";

interface QuoteAuditorPanelProps {
  quoteText: string;
  onQuoteTextChange: (t: string) => void;
  quoteImages: ClientImageAttachment[];
  onQuoteImagesChange: (imgs: ClientImageAttachment[]) => void;
  design?: SystemDesign;
  agentMarket?: MarketLookupResult[];
  city?: string;
  provider: AiProvider;
  apiKey: string;
  lang: Language;
  /** Show only the quote / ad checker (the Market tab has its own search). */
  quoteOnly?: boolean;
}

const SOURCE_META: Record<
  MarketListing["source"],
  { label: string; badgeClass: string }
> = {
  fb_marketplace: { label: "FB Marketplace", badgeClass: "bg-blue-50 text-blue-700" },
  fb_marketplace_paste: { label: "FB Ad", badgeClass: "bg-blue-50 text-blue-700" },
  olx: { label: "OLX", badgeClass: "bg-emerald-50 text-emerald-700" },
  daraz: { label: "Daraz", badgeClass: "bg-orange-50 text-orange-700" },
  store: { label: "Store", badgeClass: "bg-zinc-100 text-zinc-700" },
  manual: { label: "Manual", badgeClass: "bg-zinc-100 text-zinc-700" },
};

export function isAllowedListingUrl(url?: string): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      (parsed.hostname === "www.facebook.com" ||
        parsed.hostname === "www.olx.com.pk" ||
        parsed.hostname === "olx.com.pk" ||
        parsed.hostname === "www.daraz.pk" ||
        parsed.hostname === "daraz.pk")
    );
  } catch {
    return false;
  }
}

export function QuoteAuditorPanel({
  quoteText,
  onQuoteTextChange,
  quoteImages,
  onQuoteImagesChange,
  design,
  agentMarket,
  city,
  provider,
  apiKey,
  lang,
  quoteOnly = false,
}: QuoteAuditorPanelProps) {
  const quickChips = useMemo(() => {
    const chips: Array<{ label: string; query: string; category: PriceCategory }> = [
      {
        label: design ? `${design.panelWatt}W Panel` : "585W Panel",
        query: design ? `solar panel ${design.panelWatt}w tier 1` : "longi 585w solar panel",
        category: "panel_new_tier1",
      },
      {
        label: design && design.inverterKw > 0 ? `${design.inverterKw}kW ${design.inverterType === "on_grid" ? "On-grid" : "Hybrid"}` : "6kW Hybrid",
        query:
          design && design.inverterKw > 0
            ? `${design.inverterKw}kw ${design.inverterType === "on_grid" ? "on grid" : "hybrid"} solar inverter`
            : "6kw hybrid solar inverter",
        category: design?.inverterType === "on_grid" ? "inverter_on_grid" : "inverter_hybrid",
      },
      {
        label: "5kWh Lithium",
        query: "48v 100ah lithium solar battery",
        category: "battery_lithium",
      },
      {
        label: "Tubular Battery",
        query: "tubular solar battery 180ah",
        category: "battery_tubular",
      },
    ];
    return chips;
  }, [design]);

  const [marketQuery, setMarketQuery] = useState(agentMarket?.[0]?.query ?? quickChips[0].query);
  const [selectedCategory, setSelectedCategory] = useState<PriceCategory | undefined>(
    agentMarket?.[0]?.category ?? quickChips[0].category,
  );
  const [marketResult, setMarketResult] = useState<MarketLookupResult | null>(null);
  const [marketLoading, setMarketLoading] = useState(false);
  const [marketError, setMarketError] = useState<string | null>(null);
  const didAutoFetchRef = useRef(false);

  const displayedMarket = marketResult ?? agentMarket?.[0] ?? null;

  // Quote / Ad checker state
  const [quoteOpen, setQuoteOpen] = useState(
    quoteOnly || Boolean(quoteText.trim() || quoteImages.length > 0),
  );
  const [quoteSource, setQuoteSource] = useState<"installer_quote" | "fb_marketplace_paste">(
    "installer_quote",
  );
  const [aiAuditResult, setAiAuditResult] = useState<{ quote: Quote; audit: QuoteAudit } | null>(
    null,
  );
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const snapshot = useMemo(() => PriceSnapshot.parse(pricesRaw), []);

  const localAudit = useMemo(() => {
    if (!quoteText.trim()) return null;
    const parsed = parseQuoteTextBasic(quoteText, quoteSource);
    const audit = auditQuote(parsed, { snapshot, design });
    return { quote: parsed, audit };
  }, [quoteText, quoteSource, snapshot, design]);

  const activeAudit = aiAuditResult ?? localAudit;

  const runMarketLookup = useCallback(
    async (queryToRun: string, categoryToRun?: PriceCategory) => {
      const q = queryToRun.trim();
      if (!q) return;
      setMarketLoading(true);
      setMarketError(null);
      try {
        const params = new URLSearchParams({ q });
        if (city?.trim()) params.set("city", city.trim());
        if (categoryToRun) params.set("category", categoryToRun);
        const res = await fetch(`/api/market?${params.toString()}`);
        if (!res.ok) {
          const err = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(err?.error ?? `HTTP ${res.status}`);
        }
        const data = (await res.json()) as MarketLookupResult;
        setMarketResult(data);
      } catch (err) {
        setMarketError(err instanceof Error ? err.message : "Could not fetch live prices.");
      } finally {
        setMarketLoading(false);
      }
    },
    [city],
  );

  // Auto-fetch live marketplace listings immediately when Market opens (unless agent already supplied them)
  useEffect(() => {
    if (quoteOnly || (agentMarket && agentMarket.length > 0) || didAutoFetchRef.current) return;
    didAutoFetchRef.current = true;
    const params = new URLSearchParams({ q: quickChips[0].query, category: quickChips[0].category });
    if (city?.trim()) params.set("city", city.trim());
    let active = true;
    fetch(`/api/market?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: MarketLookupResult | null) => {
        if (active && data) setMarketResult(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [agentMarket, city, quickChips, quoteOnly]);

  async function handleImageUpload(files: FileList | null) {
    if (!files) return;
    const next: ClientImageAttachment[] = [];
    for (const file of Array.from(files).slice(0, 3 - quoteImages.length)) {
      next.push(await compressImageFile(file, "Quote / Ad Screenshot"));
    }
    onQuoteImagesChange([...quoteImages, ...next].slice(0, 3));
    setAiAuditResult(null);
  }

  async function runAiQuoteParse() {
    setAiLoading(true);
    setAiError(null);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (apiKey.trim()) {
        headers["x-ai-provider"] = provider;
        headers["x-ai-key"] = apiKey.trim();
      }

      const res = await fetch("/api/quote", {
        method: "POST",
        headers,
        body: JSON.stringify({
          source: quoteSource,
          text: quoteText || undefined,
          images: quoteImages.map(({ mimeType, base64, label }) => ({ mimeType, base64, label })),
          design,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(err.error ?? `HTTP ${res.status}`);
      }
      const data = (await res.json()) as { quote: Quote; audit: QuoteAudit };
      setAiAuditResult(data);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Could not run AI quote extraction.");
    } finally {
      setAiLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      {!quoteOnly && (
      <section className="card space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-green-soft text-green-deep">
              <Store className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-ink">
                {t(lang, "Live FB · Daraz · OLX", "لائیو فیس بک · دراز · او ایل ایکس")}
              </h2>
            </div>
          </div>
          {city && (
            <span className="inline-flex items-center gap-1 rounded-full bg-green-soft px-2.5 py-1 text-[11px] font-medium text-green-deep">
              <MapPin className="h-3 w-3" /> {city}
            </span>
          )}
        </div>

        {/* Agent pre-fetched quick switcher if audit ran multiple parts */}
        {agentMarket && agentMarket.length > 1 && (
          <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
            {agentMarket.map((m) => {
              const active = displayedMarket?.query === m.query;
              return (
                <button
                  key={m.query}
                  type="button"
                  onClick={() => {
                    setMarketResult(m);
                    setMarketQuery(m.query);
                    setSelectedCategory(m.category);
                  }}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-semibold transition ${
                    active ? "bg-green text-ink" : "bg-soft text-muted hover:text-ink"
                  }`}
                >
                  {m.query} {m.live ? `(${m.listings.length})` : ""}
                </button>
              );
            })}
          </div>
        )}

        {/* Quick component chips */}
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
          {quickChips.map((chip) => {
            const active = marketQuery.toLowerCase() === chip.query.toLowerCase();
            return (
              <button
                key={chip.label}
                type="button"
                onClick={() => {
                  setMarketQuery(chip.query);
                  setSelectedCategory(chip.category);
                  void runMarketLookup(chip.query, chip.category);
                }}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  active ? "border-green bg-green text-ink" : "border-line bg-soft text-ink/80"
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        {/* Direct Search Bar */}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void runMarketLookup(marketQuery, selectedCategory);
          }}
        >
          <input
            type="text"
            value={marketQuery}
            onChange={(e) => {
              setMarketQuery(e.target.value);
              setSelectedCategory(undefined);
            }}
            placeholder={t(lang, "Search panel, inverter, battery…", "پینل، انورٹر یا بیٹری تلاش کریں…")}
            className="flex-1 rounded-full border border-line bg-soft px-4 py-2.5 text-xs text-ink focus:border-green focus:outline-none"
          />
          <button
            type="submit"
            disabled={marketLoading || !marketQuery.trim()}
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-ink px-4 text-xs font-semibold text-white hover:bg-ink/90 disabled:opacity-50"
          >
            {marketLoading ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
            {t(lang, "Check", "چیک")}
          </button>
        </form>

        {marketError && (
          <div className="rounded-2xl bg-red-50 p-3 text-xs text-red-800">{marketError}</div>
        )}

        {/* Loading skeleton on initial fetch */}
        {!displayedMarket && !marketError && (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="shimmer h-16 rounded-2xl" />
            ))}
          </div>
        )}

        {/* Results */}
        {displayedMarket && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap gap-1.5">
                {displayedMarket.sources?.map((src) => (
                  <span
                    key={src.name}
                    title={src.error}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      src.live ? "bg-emerald-50 text-emerald-700" : "bg-soft text-muted"
                    }`}
                  >
                    {src.name === "facebook" ? "Facebook" : src.name === "olx" ? "OLX" : "Daraz"}:{" "}
                    {src.live ? `${src.count} live` : "0"}
                  </span>
                ))}
              </div>
              <span className="text-[11px] text-muted">
                {new Date(displayedMarket.fetchedAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            </div>

            {displayedMarket.snapshot && (
              <div className="flex items-center justify-between rounded-2xl bg-soft px-3.5 py-2.5 text-xs">
                <span className="font-medium text-muted">
                  {t(lang, "2026 range", "2026 مارکیٹ ریٹ")}
                </span>
                <span className="font-semibold tabular-nums text-ink">
                  {pkr(displayedMarket.snapshot.lowPkr)}–{pkr(displayedMarket.snapshot.highPkr)}{" "}
                  <span className="font-normal text-muted">/ {displayedMarket.snapshot.unit.replace("per_", "")}</span>
                </span>
              </div>
            )}

            {displayedMarket.listings.length > 0 ? (
              <div className="space-y-2">
                {displayedMarket.listings.map((item, i) => {
                  const meta = SOURCE_META[item.source];
                  return (
                    <div
                      key={`${item.source}-${i}`}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-white px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}>
                            {meta.label}
                          </span>
                          {item.condition !== "unknown" && (
                            <span className="rounded-full bg-soft px-2 py-0.5 text-[10px] capitalize text-muted">
                              {item.condition}
                            </span>
                          )}
                          {item.location && (
                            <span className="truncate text-[10px] text-muted">{item.location}</span>
                          )}
                        </div>
                        <div className="mt-1 truncate font-semibold text-ink">{item.title}</div>
                        <div className="mt-0.5 tabular-nums text-[12px] font-semibold text-green-deep">
                          {item.pricePkr ? `Rs ${item.pricePkr.toLocaleString()}` : "Price unlisted"}
                          {item.specValue ? (
                            <span className="font-normal text-muted">
                              {" "}
                              · {item.specValue}
                              {item.specUnit}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      {isAllowedListingUrl(item.url) && (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-soft px-3 py-1.5 text-[11px] font-semibold text-green-deep hover:bg-green-soft"
                        >
                          {t(lang, "Open", "کھولیں")} <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="rounded-2xl bg-soft px-3.5 py-3 text-xs text-muted">
                {displayedMarket.error ??
                  t(
                    lang,
                    "No live listings — 2026 range shown above.",
                    "لائیو اشتہار نہیں — اوپر 2026 ریٹ۔",
                  )}
              </p>
            )}
          </div>
        )}
      </section>
      )}

      {/* ── Quote / Facebook Ad Safety Checker ── */}
      <section className="card p-0">
        <button
          type="button"
          onClick={() => setQuoteOpen((o) => !o)}
          aria-expanded={quoteOpen}
          className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
        >
          <span className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <ShieldCheck className="h-4 w-4 text-green-deep" />
            {t(lang, "Check a quote or FB ad", "کوٹیشن یا فیس بک اشتہار چیک کریں")}
          </span>
          <span className="flex items-center gap-2">
            {activeAudit && (
              <span className="chip">{activeAudit.audit.safetyScore}/100</span>
            )}
            <ChevronDown className={`h-4 w-4 text-muted transition ${quoteOpen ? "rotate-180" : ""}`} />
          </span>
        </button>

        {quoteOpen && (
          <div className="space-y-3 px-5 pb-5">
            <div className="flex gap-2">
              {(
                [
                  ["installer_quote", t(lang, "Installer quote", "کوٹیشن")],
                  ["fb_marketplace_paste", t(lang, "Facebook / OLX ad", "فیس بک / او ایل ایکس")],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setQuoteSource(id);
                    setAiAuditResult(null);
                  }}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                    quoteSource === id ? "bg-green text-ink" : "bg-soft text-muted"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <textarea
              rows={3}
              value={quoteText}
              onChange={(e) => {
                onQuoteTextChange(e.target.value);
                setAiAuditResult(null);
              }}
              placeholder={
                quoteSource === "fb_marketplace_paste"
                  ? t(lang, "Paste FB Marketplace / OLX ad text…", "فیس بک یا او ایل ایکس اشتہار پیسٹ کریں…")
                  : t(lang, "Paste installer quote text…", "انسٹالر کوٹیشن پیسٹ کریں…")
              }
              className="w-full rounded-2xl border border-line bg-soft p-3 text-xs text-ink focus:border-green focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-line bg-soft px-3.5 py-2 text-xs font-semibold text-ink/80">
                <Upload className="h-3.5 w-3.5" />
                {t(lang, `Photo (${quoteImages.length}/3)`, `تصویر (${quoteImages.length}/3)`)}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => handleImageUpload(e.target.files)}
                />
              </label>

              {(quoteImages.length > 0 || quoteText.trim().length > 0) && (
                <button
                  type="button"
                  onClick={runAiQuoteParse}
                  disabled={aiLoading}
                  className="inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-2 text-xs font-semibold text-white hover:bg-ink/90 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5 text-green" />
                  {aiLoading ? t(lang, "Reading…", "پڑھ رہا ہے…") : t(lang, "Verify with AI", "اے آئی سے چیک")}
                </button>
              )}
            </div>

            {quoteImages.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {quoteImages.map((img) => (
                  <div key={img.id} className="relative">
                    <Image
                      src={img.previewUrl}
                      alt={img.label ?? "Quote screenshot"}
                      width={64}
                      height={64}
                      unoptimized
                      className="h-16 w-16 rounded-xl border border-line object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => onQuoteImagesChange(quoteImages.filter((x) => x.id !== img.id))}
                      className="absolute -right-1.5 -top-1.5 rounded-full bg-red-600 px-1.5 text-[10px] font-semibold text-white"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}

            {aiError && (
              <div className="rounded-2xl bg-amber-50 p-2.5 text-xs text-amber-900">
                {aiError}
              </div>
            )}

            {activeAudit && (
              <div className="space-y-2 rounded-2xl bg-soft p-3.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-ink">
                    {activeAudit.audit.safetyScore >= 75 ? (
                      <ShieldCheck className="h-4 w-4 text-green-deep" />
                    ) : (
                      <ShieldAlert className="h-4 w-4 text-red-600" />
                    )}
                    {t(lang, `Safety ${activeAudit.audit.safetyScore}/100`, `حفاظت ${activeAudit.audit.safetyScore}/100`)}
                  </span>
                  <span className="tabular-nums text-muted">
                    {activeAudit.audit.price.verdict.replace(/_/g, " ")}
                    {activeAudit.audit.price.quotedPkr ? ` · ${pkr(activeAudit.audit.price.quotedPkr)}` : ""}
                  </span>
                </div>

                {activeAudit.audit.findings.length === 0 ? (
                  <div className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
                    {t(lang, "Looks fair. Verify panel serials before paying.", "قیمت مناسب ہے۔ ادائیگی سے پہلے سیریل نمبر چیک کریں۔")}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {activeAudit.audit.findings.map((f, idx) => (
                      <div
                        key={`${f.code}-${idx}`}
                        className={`flex items-start gap-2 rounded-xl px-3 py-2 text-xs ${
                          f.severity === "critical"
                            ? "bg-red-50 text-red-900"
                            : f.severity === "warning"
                              ? "bg-amber-50 text-amber-900"
                              : "bg-white text-ink"
                        }`}
                      >
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{lang === "ur" && f.message.ur ? f.message.ur : f.message.en}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
