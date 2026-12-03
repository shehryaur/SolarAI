"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ExternalLink,
  Home,
  Info,
  OctagonAlert,
  Share2,
  ShieldCheck,
  Store,
  Sun,
  Wallet,
} from "lucide-react";
import type { ApplianceCategory, AuditReport, Language, MarketListing, ScenarioKind } from "@/contracts";
import appliancesJson from "@data/appliances.json";
import { JobSheetPrint } from "./JobSheetPrint";
import { isAllowedListingUrl } from "./QuoteAuditorPanel";
import { ArcGauge, pkr, t, useCountUp } from "./ui/kit";

export const SCENARIO_LABELS: Record<ScenarioKind, { en: string; ur: string }> = {
  status_quo: { en: "Stay on grid", ur: "صرف گرڈ" },
  appliance_swaps_only: { en: "Swap old appliances", ur: "پرانے آلات بدلیں" },
  on_grid_net_billing: { en: "On-grid solar", ur: "آن گرڈ سولر" },
  hybrid_tubular: { en: "Hybrid + tubular battery", ur: "ہائبرڈ + ٹیوبلر بیٹری" },
  hybrid_lithium: { en: "Hybrid + lithium battery", ur: "ہائبرڈ + لیتھیم بیٹری" },
  generator_only: { en: "Generator", ur: "جنریٹر" },
};

const APPLIANCE_NAMES = appliancesJson.items as Record<string, { en: string; ur: string }>;
const applianceName = (c: ApplianceCategory, lang: Language) => {
  const n = APPLIANCE_NAMES[c];
  return n ? (lang === "ur" ? n.ur : n.en.replace(/\s*\(.*\)$/, "")) : c.replace(/_/g, " ");
};
const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const COMPASS_UR = ["شمال", "شمال مشرق", "مشرق", "جنوب مشرق", "جنوب", "جنوب مغرب", "مغرب", "شمال مغرب"];
const dirName = (az: number, lang: Language) => (lang === "ur" ? COMPASS_UR : COMPASS)[Math.round((((az % 360) + 360) % 360) / 45) % 8];

const label = (k: ScenarioKind, lang: Language) => (lang === "ur" ? SCENARIO_LABELS[k].ur : SCENARIO_LABELS[k].en);

const SHORT_SOURCE: Record<MarketListing["source"], { label: string; cls: string }> = {
  fb_marketplace: { label: "FB", cls: "bg-blue-50 text-blue-700" },
  fb_marketplace_paste: { label: "FB", cls: "bg-blue-50 text-blue-700" },
  olx: { label: "OLX", cls: "bg-emerald-50 text-emerald-700" },
  daraz: { label: "Daraz", cls: "bg-orange-50 text-orange-700" },
  store: { label: "Store", cls: "bg-soft text-muted" },
  manual: { label: "Manual", cls: "bg-soft text-muted" },
};

export function ReportView({
  report,
  lang,
  onShare,
  onOpenMarket,
}: {
  report: AuditReport;
  lang: Language;
  onShare?: () => void;
  onOpenMarket?: () => void;
}) {
  const best = report.scenarios.find((s) => s.kind === report.recommendation.best);
  const billCut = best && best.annualGridBillBeforePkr > 0 ? Math.min(1, Math.max(0, 1 - best.annualGridBillAfterPkr / best.annualGridBillBeforePkr)) : 0;
  const savings = useCountUp(best ? Math.max(0, best.annualNetSavingsPkr) : 0);
  const alerts = report.rules.filter((r) => r.severity !== "info");
  const ranked = report.recommendation.ranking
    .map((k) => report.scenarios.find((s) => s.kind === k))
    .filter((s): s is NonNullable<typeof s> => !!s && s.kind !== "status_quo");
  const summary = lang === "ur" && report.summary.ur ? report.summary.ur : report.summary.en;
  const budgetFit = report.recommendation.budget;

  return (
    <div className="space-y-4">
      {/* Hero result */}
      <section className="no-print rise">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-2 rounded-full bg-green px-3.5 py-1.5 text-xs font-semibold text-ink">
            <span className="flex h-4 w-4 items-center justify-center rounded-full bg-card">
              <ShieldCheck className="h-3 w-3 text-green-deep" />
            </span>
            {t(lang, "Best for your home", "آپ کے گھر کے لیے بہترین")}
          </div>
          {budgetFit && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${
                budgetFit.fits ? "bg-green-soft text-green-deep" : "bg-amber-50 text-amber-900"
              }`}
            >
              <Wallet className="h-3 w-3" />
              {pkr(budgetFit.budgetPkr)}
            </span>
          )}
        </div>
        <h1 className="mt-3 text-[28px] font-semibold leading-tight">{label(report.recommendation.best, lang)}</h1>
        {best?.design && (
          <p className="mt-0.5 text-sm text-muted">
            {best.design.pvKw} kW{best.design.batteryKwhNominal > 0 ? ` · ${best.design.batteryKwhNominal} kWh` : ""}
          </p>
        )}
        <p className={`mt-1.5 text-[13px] text-ink/80 ${lang === "ur" ? "font-urdu text-right" : ""}`}>{summary}</p>
      </section>

      {best && (
        <section className="card no-print rise-2 pt-5">
          <ArcGauge value={billCut} minLabel="0%" maxLabel="100%">
            <span className="text-xs text-muted">{t(lang, "You save / year", "سالانہ بچت")}</span>
            <span className="text-[34px] font-semibold leading-none tracking-tight">{pkr(savings)}</span>
            <span className="mt-2 rounded-full bg-green-soft px-3 py-1 text-xs font-medium text-green-deep">
              {t(lang, `${Math.round(billCut * 100)}% off grid bill`, `بل میں ${Math.round(billCut * 100)}% کمی`)}
            </span>
          </ArcGauge>
          <div className="-mt-2 grid grid-cols-3 gap-2 text-center">
            <Stat k={t(lang, "Pays back", "واپسی")} v={best.paybackYears !== null ? `${best.paybackYears.toFixed(1)} ${t(lang, "yrs", "سال")}` : "—"} />
            <Stat k={t(lang, "Costs", "لاگت")} v={pkr(best.capexPkr)} />
            <Stat k={t(lang, "10-yr gain", "10 سالہ فائدہ")} v={pkr(best.tenYearNetPkr)} />
          </div>

          {(budgetFit || report.recommendation.doSwapsFirst) && (
            <div className="mt-3 space-y-1.5">
              {budgetFit && (
                <p className={`flex items-center gap-2 rounded-2xl px-3 py-2 text-xs font-medium ${budgetFit.fits ? "bg-green-soft text-green-deep" : "bg-amber-50 text-amber-900"}`}>
                  <Wallet className="h-3.5 w-3.5 shrink-0" />
                  <span className={lang === "ur" && budgetFit.note.ur ? "font-urdu text-right" : ""}>
                    {lang === "ur" && budgetFit.note.ur ? budgetFit.note.ur : budgetFit.note.en}
                  </span>
                </p>
              )}
              {report.recommendation.doSwapsFirst && (
                <p className="flex items-center gap-2 rounded-2xl bg-green-soft px-3 py-2 text-xs font-medium text-green-deep">
                  <Info className="h-3.5 w-3.5 shrink-0" /> {t(lang, "Swap old appliances first — smaller system needed.", "پہلے پرانے آلات بدلیں — کم سولر لگے گا۔")}
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {/* Compact rule alerts */}
      {alerts.length > 0 && (
        <section className="no-print space-y-1.5">
          {alerts.map((r, i) => (
            <div key={i} className={`flex items-center gap-2.5 rounded-2xl px-3.5 py-2.5 text-xs font-medium ${r.severity === "block" ? "bg-red-50 text-red-900" : "bg-amber-50 text-amber-900"}`}>
              {r.severity === "block" ? <OctagonAlert className="h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
              <span className={lang === "ur" && r.message.ur ? "font-urdu text-right" : ""}>{lang === "ur" && r.message.ur ? r.message.ur : r.message.en}</span>
            </div>
          ))}
        </section>
      )}

      {/* Live Marketplace Checks (FB · Daraz · OLX) surfaced directly */}
      <LiveMarketPreview report={report} lang={lang} onOpenMarket={onOpenMarket} />

      <HomeAndRoof report={report} lang={lang} />

      {/* Options carousel */}
      <section className="no-print">
        <h2 className="mb-3 px-1 text-[17px] font-semibold">{t(lang, "All options", "تمام آپشنز")}</h2>
        <div className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1">
          {ranked.map((s) => {
            const isBest = s.kind === report.recommendation.best;
            return (
              <article key={s.kind} className={`w-[210px] shrink-0 snap-start rounded-[24px] p-4 ${isBest ? "bg-green" : "bg-card"} ${s.feasible ? "" : "opacity-60"}`}>
                <h3 className="text-sm font-semibold leading-snug">{label(s.kind, lang)}</h3>
                <p className={`mt-0.5 text-xs ${isBest ? "text-ink/70" : "text-muted"}`}>
                  {s.design ? `${s.design.pvKw} kW${s.design.batteryKwhNominal > 0 ? ` · ${s.design.batteryKwhNominal} kWh` : ""}` : "—"}
                </p>
                <dl className="mt-4 space-y-2 text-xs">
                  <Pair k={t(lang, "Saves / yr", "سالانہ بچت")} v={pkr(s.annualNetSavingsPkr)} />
                  <Pair k={t(lang, "Payback", "واپسی")} v={s.paybackYears !== null ? `${s.paybackYears.toFixed(1)} ${t(lang, "yrs", "سال")}` : t(lang, "Never", "کبھی نہیں")} />
                  <Pair k={t(lang, "Backup", "بیک اپ")} v={`${s.energy.outageHoursCoveredPerDay} h`} />
                </dl>
              </article>
            );
          })}
        </div>
      </section>

      {/* Swaps */}
      {report.swaps.length > 0 && (
        <Collapsible title={t(lang, "Quick wins", "فوری بچت")} badge={`${report.swaps.length}`}>
          <ul className="space-y-2">
            {report.swaps.map((sw, i) => (
              <li key={i} className="flex items-center justify-between gap-3 rounded-2xl bg-soft px-4 py-3 text-sm">
                <span>
                  {sw.quantity}× {sw.fromCategory.replace(/_/g, " ")} → {sw.toCategory.replace(/_/g, " ")}
                </span>
                <span className="shrink-0 text-right text-xs">
                  <b className="block text-green-deep">{pkr(sw.pkrSavedPerYear)}/yr</b>
                  <span className="text-muted">{sw.paybackMonths.toFixed(0)} mo</span>
                </span>
              </li>
            ))}
          </ul>
        </Collapsible>
      )}

      {/* Bill check */}
      {report.billCheck && report.billCheck.status !== "ok" && (
        <Collapsible title={t(lang, "Bill check", "بل کی جانچ")} badge="!">
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
            {report.billCheck.issues.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </Collapsible>
      )}

      {/* Quote verdict */}
      {report.quoteAudit && (
        <Collapsible title={t(lang, "Your quote", "آپ کی کوٹیشن")} badge={`${report.quoteAudit.safetyScore}/100`}>
          <ul className="space-y-2">
            {report.quoteAudit.findings.map((f, i) => (
              <li key={i} className={`rounded-2xl px-4 py-3 text-sm ${f.severity === "critical" ? "bg-red-50 text-red-900" : f.severity === "warning" ? "bg-amber-50 text-amber-900" : "bg-soft"}`}>
                {lang === "ur" && f.message.ur ? f.message.ur : f.message.en}
              </li>
            ))}
          </ul>
        </Collapsible>
      )}

      {/* Job sheet */}
      {report.jobSheet && (
        <Collapsible title={t(lang, "Installer job sheet", "انسٹالر جاب شیٹ")} printOpen>
          <JobSheetPrint jobSheet={report.jobSheet} city={report.site.city} lang={lang} />
        </Collapsible>
      )}

      <div className="no-print flex flex-wrap items-center justify-center gap-2 pt-1 text-[11px] text-muted">
        <span className="chip bg-card text-muted">
          <ShieldCheck className="h-3 w-3" /> {report.verifier.passed ? t(lang, "Numbers verified", "اعداد کی تصدیق") : t(lang, "Check numbers", "اعداد چیک کریں")}
        </span>
        <span className="chip bg-card text-muted">NEPRA 2026</span>
        {onShare && (
          <button type="button" onClick={onShare} className="chip bg-card text-ink">
            <Share2 className="h-3 w-3" /> {t(lang, "Share", "شیئر")}
          </button>
        )}
      </div>
    </div>
  );
}

/** Live FB Marketplace / OLX / Daraz equipment price cards directly on the report. */
function LiveMarketPreview({
  report,
  lang,
  onOpenMarket,
}: {
  report: AuditReport;
  lang: Language;
  onOpenMarket?: () => void;
}) {
  const marketChecks = report.market ?? [];
  const allListings = marketChecks.flatMap((m) => m.listings).slice(0, 4);

  if (marketChecks.length === 0 && !onOpenMarket) return null;

  return (
    <section className="card no-print space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Store className="h-4 w-4 text-green-deep" />
          <h2 className="text-[15px] font-semibold">{t(lang, "Live market prices", "لائیو مارکیٹ قیمتیں")}</h2>
        </div>
        {onOpenMarket && (
          <button
            type="button"
            onClick={onOpenMarket}
            className="inline-flex items-center gap-1 rounded-full bg-green-soft px-3 py-1 text-xs font-semibold text-green-deep transition hover:brightness-95"
          >
            {t(lang, "Browse Market", "مارکیٹ دیکھیں")}
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {allListings.length > 0 ? (
        <ul className="space-y-2">
          {allListings.map((item, idx) => {
            const badge = SHORT_SOURCE[item.source];
            return (
              <li
                key={`${item.source}-${idx}`}
                className="flex items-center justify-between gap-2 rounded-2xl bg-soft px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                      {badge.label}
                    </span>
                    <span className="truncate font-semibold text-ink">{item.title}</span>
                  </div>
                  <div className="mt-0.5 tabular-nums text-[11px] text-muted">
                    {item.pricePkr ? `Rs ${item.pricePkr.toLocaleString()}` : t(lang, "Price unlisted", "قیمت درج نہیں")}
                    {item.location ? ` · ${item.location}` : ""}
                  </div>
                </div>
                {isAllowedListingUrl(item.url) && (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 rounded-full bg-card p-1.5 text-green-deep hover:bg-green-soft"
                    aria-label={t(lang, "Open listing", "اشتہار کھولیں")}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      ) : marketChecks.length > 0 ? (
        <div className="space-y-1.5">
          {marketChecks.map((m) => (
            <div key={m.query} className="flex items-center justify-between gap-2 rounded-2xl bg-soft px-3.5 py-2.5 text-xs">
              <span className="truncate font-medium text-ink">{m.query}</span>
              <span className="shrink-0 tabular-nums font-semibold text-green-deep">
                {m.snapshot
                  ? `${pkr(m.snapshot.lowPkr)}–${pkr(m.snapshot.highPkr)}`
                  : t(lang, "Check Market", "مارکیٹ دیکھیں")}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted">
          {t(lang, "Tap Browse Market for live Facebook, Daraz & OLX prices.", "لائیو فیس بک، دراز اور او ایل ایکس ریٹ کے لیے مارکیٹ کھولیں۔")}
        </p>
      )}
    </section>
  );
}

/** What we think is in the home (often estimated from the bill) and what the roof photos showed. */
function HomeAndRoof({ report, lang }: { report: AuditReport; lang: Language }) {
  const items = report.load.appliances;
  const estimated = items.some((a) => a.estimated);
  const shading = report.shading;
  const scan = report.roofScan;
  if (!items.length && !shading && !scan) return null;
  return (
    <div className="no-print grid gap-3">
      {items.length > 0 && (
        <section className="card">
          <div className="flex items-center gap-2">
            <Home className="h-4 w-4 text-green-deep" />
            <h2 className="text-[15px] font-semibold">{t(lang, "Your home", "آپ کا گھر")}</h2>
            {estimated && <span className="chip ml-auto">{t(lang, "From bill", "بل سے")}</span>}
          </div>
          <ul className="mt-3 flex flex-wrap gap-2">
            {items.map((a) => (
              <li key={a.id} className={`rounded-full px-3 py-1.5 text-xs font-medium ${a.estimated ? "bg-soft text-ink" : "bg-green-soft text-green-deep"}`}>
                {a.quantity}× {applianceName(a.category, lang)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {(shading || scan) && (
        <section className="card">
          <div className="flex items-center gap-2">
            <Sun className="h-4 w-4 text-green-deep" />
            <h2 className="text-[15px] font-semibold">{t(lang, "Roof shade", "چھت پر سایہ")}</h2>
            <span className="chip ml-auto">
              {shading && shading.annualLossPctHigh > 0
                ? t(lang, `${shading.annualLossPct.toFixed(1)}% loss/yr`, `${shading.annualLossPct.toFixed(1)}٪ کمی`)
                : t(lang, "Clear", "صاف")}
            </span>
          </div>
          {shading && shading.obstacles.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {shading.obstacles.map((o) => (
                <li key={o.id} className="flex items-center justify-between gap-3 rounded-2xl bg-soft px-3.5 py-2 text-xs">
                  <span className="truncate font-medium">{o.label}</span>
                  <span className="shrink-0 text-muted">
                    {dirName(o.azimuthDeg, lang)} · {o.heightRangeM[0]}–{o.heightRangeM[1]} m
                  </span>
                </li>
              ))}
            </ul>
          )}
          {scan && (
            <p className="mt-2.5 text-[11px] text-muted">
              {t(lang, `${scan.photos} roof photo${scan.photos === 1 ? "" : "s"} checked`, `${scan.photos} تصاویر سے جانچا`)}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-2xl bg-soft px-2 py-3">
      <div className="text-[11px] text-muted">{k}</div>
      <div className="mt-0.5 text-sm font-semibold">{v}</div>
    </div>
  );
}

function Pair({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="opacity-70">{k}</dt>
      <dd className="font-semibold">{v}</dd>
    </div>
  );
}

function Collapsible({ title, badge, children, printOpen }: { title: string; badge?: string; children: React.ReactNode; printOpen?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <section className={`card p-0 ${printOpen ? "" : "no-print"}`}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="no-print flex w-full items-center justify-between gap-3 px-5 py-4 text-left">
        <span className="text-[15px] font-semibold">{title}</span>
        <span className="flex items-center gap-2">
          {badge && <span className="chip">{badge}</span>}
          <ChevronDown className={`h-4 w-4 transition ${open ? "rotate-180" : ""}`} />
        </span>
      </button>
      <div className={`${open ? "block" : "hidden"} px-5 pb-5 ${printOpen ? "print:block" : ""}`}>{children}</div>
    </section>
  );
}
