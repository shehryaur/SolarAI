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
} from "lucide-react";
import pricesRaw from "@data/prices-snapshot.json";
import {
  PriceSnapshot,
  type AiProvider,
  type Language,
  type MarketLookupResult,
  type Quote,
  type QuoteAudit,
  type SystemDesign,
} from "@/contracts";
import { auditQuote, parseQuoteTextBasic } from "@/engine/quote";
import { compressImageFile, type ClientImageAttachment } from "./imageUtils";

const SAMPLE_RISKY_QUOTE = `10x Longi 585W Bifacial Panels - Rs 140,000
1x 6kW Hybrid Inverter - Rs 165,000
Standard L2 Stand + Installation
DC Cable 2.5mm wire 30m
Total: Rs 360,000`;

const SAMPLE_FB_AD = `URGENT SALE: 8 pieces Jinko 585W N-type solar panels Rs 96,000 only Lahore! Fresh container lot, send Rs 15,000 advance on Easypaisa to book delivery today.`;

interface QuoteAuditorPanelProps {
  quoteText: string;
  onQuoteTextChange: (t: string) => void;
  quoteImages: ClientImageAttachment[];
  onQuoteImagesChange: (imgs: ClientImageAttachment[]) => void;
  design?: SystemDesign;
  provider: AiProvider;
  apiKey: string;
  lang: Language;
}

export function QuoteAuditorPanel({
  quoteText,
  onQuoteTextChange,
  quoteImages,
  onQuoteImagesChange,
  design,
  provider,
  apiKey,
  lang,
}: QuoteAuditorPanelProps) {
  const [sourceMode, setSourceMode] = useState<"installer_quote" | "fb_marketplace_paste" | "olx_lookup">(
    "installer_quote",
  );
  const [olxQuery, setOlxQuery] = useState("longi 585w solar panel");
  const [olxResult, setOlxResult] = useState<MarketLookupResult | null>(null);
  const [olxLoading, setOlxLoading] = useState(false);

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

  async function runOlxLookup() {
    setOlxLoading(true);
    try {
      const res = await fetch(`/api/market?q=${encodeURIComponent(olxQuery)}`);
      if (res.ok) {
        const data = (await res.json()) as MarketLookupResult;
        setOlxResult(data);
      }
    } catch {
      // Handled gracefully
    } finally {
      setOlxLoading(false);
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
      <div className="rounded-2xl border border-[#E5E1D8] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[#0F1E1A]">
              <ShieldCheck className="h-4 w-4 text-amber-600" />
              {lang === "ur"
                ? "کوٹیشن، او ایل ایکس اور فیس بک مارکیٹ آڈیٹر"
                : "Installer Quote, OLX & FB Marketplace Auditor"}
            </h3>
            <p className="text-xs text-zinc-500">
              Checks DC SPD, polarized breakers, earthing, wire gauge, B-grade panel pricing, and deposit scams.
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {(
            [
              ["installer_quote", "Installer Quote Check"],
              ["fb_marketplace_paste", "FB Marketplace Paste / Screenshot"],
              ["olx_lookup", "OLX Live Price Check"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSourceMode(id);
                setAiAuditResult(null);
              }}
              className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                sourceMode === id
                  ? "border-amber-600 bg-amber-50 text-amber-950"
                  : "border-[#E5E1D8] bg-[#FAF8F4] text-zinc-700"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* OLX Lookup Tab */}
        {sourceMode === "olx_lookup" ? (
          <div className="mt-4 space-y-3">
            <div className="flex gap-2">
              <input
                type="text"
                value={olxQuery}
                onChange={(e) => setOlxQuery(e.target.value)}
                placeholder="e.g. longi 585w panel, 6kw hybrid inverter, 5kwh lithium"
                className="flex-1 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] px-3 py-2 text-xs"
              />
              <button
                type="button"
                onClick={runOlxLookup}
                disabled={olxLoading}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F1E1A] px-4 py-2 text-xs font-bold text-white hover:bg-zinc-800 disabled:opacity-50"
              >
                <Search className="h-3.5 w-3.5" />
                {olxLoading ? "Checking..." : "Search OLX"}
              </button>
            </div>

            {olxResult && (
              <div className="space-y-2 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[#0F1E1A]">
                    {olxResult.live ? "Live OLX Listings Found" : "Snapshot Fallback Active"}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
                      olxResult.live
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-900"
                    }`}
                  >
                    live: {String(olxResult.live)}
                  </span>
                </div>

                {olxResult.snapshot && (
                  <div className="rounded-lg bg-white p-2.5 text-xs border border-[#E5E1D8]">
                    <div className="font-semibold text-zinc-700">
                      Verified 2026 Benchmark ({olxResult.snapshot.category}):
                    </div>
                    <div className="mt-1 font-mono text-[#0F1E1A]">
                      Low: Rs {olxResult.snapshot.lowPkr.toLocaleString()} · Typical: Rs{" "}
                      {olxResult.snapshot.typicalPkr.toLocaleString()} · High: Rs{" "}
                      {olxResult.snapshot.highPkr.toLocaleString()} ({olxResult.snapshot.unit})
                    </div>
                    {olxResult.snapshot.note && (
                      <div className="mt-1 text-[11px] text-zinc-500">{olxResult.snapshot.note}</div>
                    )}
                  </div>
                )}

                {olxResult.error && (
                  <div className="text-[11px] text-amber-800">{olxResult.error}</div>
                )}

                {olxResult.listings.length > 0 && (
                  <div className="space-y-1.5">
                    {olxResult.listings.map((item, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-xs border border-[#E5E1D8]"
                      >
                        <div>
                          <div className="font-semibold text-[#0F1E1A]">{item.title}</div>
                          <div className="font-mono text-[11px] text-zinc-500">
                            {item.pricePkr ? `Rs ${item.pricePkr.toLocaleString()}` : "Price unlisted"}
                            {item.specValue ? ` · ${item.specValue}${item.specUnit}` : ""}
                          </div>
                        </div>
                        {item.url && item.url.startsWith("https://www.olx.com.pk/") && (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-amber-700 hover:underline"
                          >
                            OLX <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          /* Quote or FB Marketplace Paste / Screenshot */
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setSourceMode("installer_quote");
                  onQuoteTextChange(SAMPLE_RISKY_QUOTE);
                  setAiAuditResult(null);
                }}
                className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
              >
                Load Risky Sample Quote
              </button>
              <button
                type="button"
                onClick={() => {
                  setSourceMode("fb_marketplace_paste");
                  onQuoteTextChange(SAMPLE_FB_AD);
                  setAiAuditResult(null);
                }}
                className="rounded-lg border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-900 hover:bg-red-100"
              >
                Load Suspicious FB Marketplace Ad
              </button>
            </div>

            <textarea
              rows={4}
              value={quoteText}
              onChange={(e) => {
                onQuoteTextChange(e.target.value);
                setAiAuditResult(null);
              }}
              placeholder={
                sourceMode === "fb_marketplace_paste"
                  ? "Paste Facebook Marketplace solar ad text & price here (or upload screenshot below)..."
                  : "Paste installer quote line items & total PKR (or upload quote photo/PDF screenshot below)..."
              }
              className="w-full rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 text-xs text-[#0F1E1A] focus:border-amber-600 focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100">
                <Upload className="h-3.5 w-3.5" />
                Upload Quote / FB Screenshot ({quoteImages.length}/3)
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
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F1E1A] px-3.5 py-2 text-xs font-bold text-white hover:bg-zinc-800 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                  {aiLoading ? "Parsing via AI..." : "Deep AI Extract & Audit"}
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
                      className="h-16 w-16 rounded-lg border border-[#E5E1D8] object-cover"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onQuoteImagesChange(quoteImages.filter((x) => x.id !== img.id))
                      }
                      className="absolute -right-1.5 -top-1.5 rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}

            {aiError && (
              <div className="rounded-xl bg-amber-50 p-2.5 text-xs text-amber-900">
                AI screenshot parse skipped ({aiError}) — showing deterministic rule audit for pasted text.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Audit Verdict Display */}
      {activeAudit && sourceMode !== "olx_lookup" && (
        <div className="rounded-2xl border border-[#E5E1D8] bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E1D8] pb-3">
            <div className="flex items-center gap-2">
              {activeAudit.audit.safetyScore >= 75 ? (
                <ShieldCheck className="h-5 w-5 text-emerald-600" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-red-600" />
              )}
              <div>
                <div className="text-sm font-bold text-[#0F1E1A]">
                  Safety Score: {activeAudit.audit.safetyScore}/100
                </div>
                <div className="font-mono text-xs text-zinc-500">
                  Price Verdict: {activeAudit.audit.price.verdict.toUpperCase()}
                  {activeAudit.audit.price.quotedPkr
                    ? ` · Quoted Rs ${activeAudit.audit.price.quotedPkr.toLocaleString()}`
                    : ""}
                  {activeAudit.audit.price.marketLowPkr && activeAudit.audit.price.marketHighPkr
                    ? ` (Market Rs ${activeAudit.audit.price.marketLowPkr.toLocaleString()}–${activeAudit.audit.price.marketHighPkr.toLocaleString()})`
                    : ""}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-3 space-y-2">
            {activeAudit.audit.findings.length === 0 ? (
              <div className="rounded-xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-900">
                No major safety or pricing anomalies detected. Still verify under-glass panel serial barcodes before final payment.
              </div>
            ) : (
              activeAudit.audit.findings.map((f, idx) => (
                <div
                  key={`${f.code}-${idx}`}
                  className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${
                    f.severity === "critical"
                      ? "border-red-200 bg-red-50 text-red-950"
                      : f.severity === "warning"
                        ? "border-amber-200 bg-amber-50 text-amber-950"
                        : "border-zinc-200 bg-zinc-50 text-zinc-800"
                  }`}
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <div className="font-mono text-[10px] font-bold uppercase opacity-75">
                      {f.code} · {f.severity}
                    </div>
                    <p className="mt-0.5 font-semibold">{f.message.en}</p>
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
