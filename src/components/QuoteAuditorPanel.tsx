"use client";

import Image from "next/image";
import { useMemo, useState } from "react";
import {
  Search,
  ShieldAlert,
  ShieldCheck,
  Upload,
  Sparkles,
  ExternalLink,
  AlertTriangle,
  MapPin,
} from "lucide-react";
import pricesRaw from "@data/prices-snapshot.json";
import {
  PriceSnapshot,
  type AiProvider,
  type Language,
  type MarketListing,
  type MarketLookupResult,
  type Quote,
  type QuoteAudit,
  type SystemDesign,
} from "@/contracts";
import { auditQuote, parseQuoteTextBasic } from "@/engine/quote";
import { compressImageFile, type ClientImageAttachment } from "./imageUtils";

interface QuoteAuditorPanelProps {
  quoteText: string;
  onQuoteTextChange: (t: string) => void;
  quoteImages: ClientImageAttachment[];
  onQuoteImagesChange: (imgs: ClientImageAttachment[]) => void;
  design?: SystemDesign;
  city?: string;
  provider: AiProvider;
  apiKey: string;
  lang: Language;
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

function isAllowedListingUrl(url?: string): url is string {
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
  city,
  provider,
  apiKey,
  lang,
}: QuoteAuditorPanelProps) {
  const [sourceMode, setSourceMode] = useState<"installer_quote" | "fb_marketplace_paste" | "market_lookup">(
    "installer_quote",
  );
  const [marketQuery, setMarketQuery] = useState("longi 585w solar panel");
  const [marketResult, setMarketResult] = useState<MarketLookupResult | null>(null);
  const [marketLoading, setMarketLoading] = useState(false);
  const [marketError, setMarketError] = useState<string | null>(null);

  const [aiAuditResult, setAiAuditResult] = useState<{ quote: Quote; audit: QuoteAudit } | null>(
    null,
  );
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const snapshot = useMemo(() => PriceSnapshot.parse(pricesRaw), []);

  const localAudit = useMemo(() => {
    if (!quoteText.trim()) return null;
    const src: Quote["source"] =
      sourceMode === "fb_marketplace_paste" ? "fb_marketplace_paste" : "installer_quote";
    const parsed = parseQuoteTextBasic(quoteText, src);
    const audit = auditQuote(parsed, { snapshot, design });
    return { quote: parsed, audit };
  }, [quoteText, sourceMode, snapshot, design]);

  const activeAudit = aiAuditResult ?? localAudit;

  async function runMarketLookup() {
    if (!marketQuery.trim()) return;
    setMarketLoading(true);
    setMarketError(null);
    try {
      const params = new URLSearchParams({ q: marketQuery.trim() });
      if (city?.trim()) params.set("city", city.trim());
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
  }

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
        "x-ai-provider": provider,
      };
      if (apiKey.trim()) headers["x-ai-key"] = apiKey.trim();

      const res = await fetch("/api/quote", {
        method: "POST",
        headers,
        body: JSON.stringify({
          source: sourceMode === "fb_marketplace_paste" ? "fb_marketplace_paste" : "installer_quote",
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
      {/* Mode Switcher */}
      <div className="rounded-[24px] bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <ShieldCheck className="h-4 w-4 text-green-deep" />
              {lang === "ur" ? "کہاں سے؟" : "What are you checking?"}
            </h3>
          </div>
          {city && (
            <span className="inline-flex items-center gap-1 rounded-full bg-green-soft px-2.5 py-1 text-[11px] font-medium text-green-deep">
              <MapPin className="h-3 w-3" /> {city}
            </span>
          )}
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {(
            [
              ["installer_quote", lang === "ur" ? "کوٹیشن" : "Quote"],
              ["fb_marketplace_paste", lang === "ur" ? "فیس بک اشتہار" : "Facebook ad"],
              ["market_lookup", lang === "ur" ? "لائیو مارکیٹ" : "Live FB / OLX / Daraz"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSourceMode(id);
                setAiAuditResult(null);
              }}
              className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition ${
                sourceMode === id
                  ? "border-green bg-green text-ink"
                  : "border-line bg-soft text-zinc-700"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Live Marketplace Lookup Tab */}
        {sourceMode === "market_lookup" ? (
          <div className="mt-4 space-y-3">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                runMarketLookup();
              }}
            >
              <input
                type="text"
                value={marketQuery}
                onChange={(e) => setMarketQuery(e.target.value)}
                placeholder="e.g. longi 585w panel, 6kw hybrid inverter"
                className="flex-1 rounded-2xl border border-line bg-soft px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={marketLoading || !marketQuery.trim()}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-ink px-4 py-2 text-xs font-semibold text-white hover:bg-ink/90 disabled:opacity-50"
              >
                <Search className="h-3.5 w-3.5" />
                {marketLoading ? "…" : lang === "ur" ? "تلاش" : "Search"}
              </button>
            </form>

            {marketError && (
              <div className="rounded-2xl bg-red-50 p-2.5 text-xs text-red-800">{marketError}</div>
            )}

            {marketResult && (
              <div className="space-y-2.5 rounded-2xl border border-line bg-soft p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-ink">
                    {marketResult.live
                      ? `${marketResult.listings.length} live listings found`
                      : "No live listings returned"}
                  </span>
                  <span className="text-[11px] text-muted">
                    {new Date(marketResult.fetchedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </div>

                {/* Per-source status */}
                {marketResult.sources && marketResult.sources.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {marketResult.sources.map((src) => (
                      <span
                        key={src.name}
                        title={src.error}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          src.live
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-zinc-200/70 text-zinc-600"
                        }`}
                      >
                        {src.name === "facebook" ? "Facebook" : src.name === "olx" ? "OLX" : "Daraz"}:{" "}
                        {src.live ? `${src.count} live` : "blocked / 0"}
                      </span>
                    ))}
                  </div>
                )}

                {marketResult.snapshot && (
                  <div className="rounded-xl border border-line bg-white p-2.5 text-xs">
                    <div className="font-semibold text-zinc-700">2026 Market Reference</div>
                    <div className="mt-1 tabular-nums text-ink">
                      Rs {marketResult.snapshot.lowPkr.toLocaleString()}–{marketResult.snapshot.highPkr.toLocaleString()}{" "}
                      <span className="text-muted">({marketResult.snapshot.unit})</span>
                    </div>
                  </div>
                )}

                {marketResult.error && (
                  <div className="text-[11px] text-amber-800">{marketResult.error}</div>
                )}

                {marketResult.listings.length > 0 && (
                  <div className="space-y-1.5">
                    {marketResult.listings.map((item, i) => {
                      const meta = SOURCE_META[item.source];
                      return (
                        <div
                          key={`${item.source}-${i}`}
                          className="flex items-start justify-between gap-2 rounded-xl border border-line bg-white px-3 py-2 text-xs"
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
                            </div>
                            <div className="mt-1 font-semibold text-ink">{item.title}</div>
                            <div className="mt-0.5 tabular-nums text-[11px] text-muted">
                              {item.pricePkr ? `Rs ${item.pricePkr.toLocaleString()}` : "Price unlisted"}
                              {item.specValue ? ` · ${item.specValue}${item.specUnit}` : ""}
                              {item.location ? ` · ${item.location}` : ""}
                            </div>
                          </div>
                          {isAllowedListingUrl(item.url) && (
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-soft px-2.5 py-1 text-[11px] font-semibold text-green-deep hover:underline"
                            >
                              Open <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          /* Quote or FB Marketplace Paste / Screenshot */
          <div className="mt-4 space-y-3">
            <textarea
              rows={4}
              value={quoteText}
              onChange={(e) => {
                onQuoteTextChange(e.target.value);
                setAiAuditResult(null);
              }}
              placeholder={
                sourceMode === "fb_marketplace_paste"
                  ? "Paste the Facebook Marketplace / OLX ad text here…"
                  : "Paste your installer quotation text here…"
              }
              className="w-full rounded-2xl border border-line bg-soft p-3 text-xs text-ink focus:border-green focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border border-line bg-soft px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-soft">
                <Upload className="h-3.5 w-3.5" />
                Photo ({quoteImages.length}/3)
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
                  className="inline-flex items-center gap-1.5 rounded-2xl bg-ink px-3.5 py-2 text-xs font-semibold text-white hover:bg-ink/90 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5 text-green" />
                  {aiLoading ? "Reading…" : "Read with AI"}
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
                      className="h-16 w-16 rounded-lg border border-line object-cover"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onQuoteImagesChange(quoteImages.filter((x) => x.id !== img.id))
                      }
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
                AI unavailable ({aiError}). Showing the basic check.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Audit Verdict Display */}
      {activeAudit && sourceMode !== "market_lookup" && (
        <div className="rounded-[24px] bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <div className="flex items-center gap-2">
              {activeAudit.audit.safetyScore >= 75 ? (
                <ShieldCheck className="h-5 w-5 text-emerald-600" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-red-600" />
              )}
              <div>
                <div className="text-sm font-semibold text-ink">
                  Safety {activeAudit.audit.safetyScore}/100
                </div>
                <div className="tabular-nums text-xs text-muted">
                  Price: {activeAudit.audit.price.verdict.replace(/_/g, " ")}
                  {activeAudit.audit.price.quotedPkr
                    ? ` · Quoted Rs ${activeAudit.audit.price.quotedPkr.toLocaleString()}`
                    : ""}
                  {activeAudit.audit.price.marketLowPkr && activeAudit.audit.price.marketHighPkr
                    ? ` · market Rs ${activeAudit.audit.price.marketLowPkr.toLocaleString()}–${activeAudit.audit.price.marketHighPkr.toLocaleString()}`
                    : ""}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-3 space-y-2">
            {activeAudit.audit.findings.length === 0 ? (
              <div className="rounded-2xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-900">
                Looks fine. Check panel serial numbers before paying.
              </div>
            ) : (
              activeAudit.audit.findings.map((f, idx) => (
                <div
                  key={`${f.code}-${idx}`}
                  className={`flex items-start gap-2 rounded-2xl border p-3 text-xs ${
                    f.severity === "critical"
                      ? "border-red-200 bg-red-50 text-red-950"
                      : f.severity === "warning"
                        ? "border-amber-200 bg-amber-50 text-amber-950"
                        : "border-zinc-200 bg-zinc-50 text-zinc-800"
                  }`}
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-medium">{f.message.en}</p>
                    {lang === "ur" && f.message.ur && (
                      <p className="font-urdu mt-1 text-right">{f.message.ur}</p>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
