"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Home,
  Info,
  OctagonAlert,
  Share2,
  ShieldCheck,
  Sun,
  Wallet,
} from "lucide-react";
import type { ApplianceCategory, AuditReport, Language, ScenarioKind } from "@/contracts";
import appliancesJson from "@data/appliances.json";
import { JobSheetPrint } from "./JobSheetPrint";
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

export function ReportView({
  report,
  lang,
  onShare,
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
  const msg = (m: { en: string; ur?: string }) => (lang === "ur" && m.ur ? m.ur : m.en);

  // One panel at a time instead of a long scroll.
  const panels = [
    alerts.some((a) => a.severity === "block") && { id: "alerts", label: t(lang, "Alerts", "انتباہ"), badge: alerts.length },
    report.billSummary && { id: "bill", label: t(lang, "Bill", "بل") },
    { id: "options", label: t(lang, "Options", "آپشنز") },
    (report.load.appliances.length > 0 || report.shading || report.roofScan) && { id: "home", label: t(lang, "Home", "گھر") },
    report.swaps.length > 0 && { id: "wins", label: t(lang, "Quick wins", "فوری بچت"), badge: report.swaps.length },
    report.quoteAudit && { id: "quote", label: t(lang, "Quote", "کوٹیشن") },
    report.jobSheet && { id: "job", label: t(lang, "Job sheet", "جاب شیٹ") },
    !alerts.some((a) => a.severity === "block") && alerts.length > 0 && { id: "alerts", label: t(lang, "Alerts", "انتباہ"), badge: alerts.length },
  ].filter(Boolean) as { id: string; label: string; badge?: number }[];
  const [panel, setPanel] = useState(panels[0]?.id ?? "options");

  return (
    <div className="space-y-3">
      {/* Headline */}
      <section className="no-print rise flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-green-deep">
            <ShieldCheck className="h-3.5 w-3.5" />
            {t(lang, "Best for your home", "آپ کے گھر کے لیے بہترین")}
            {budgetFit && (
              <span className={`ml-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${budgetFit.fits ? "bg-green-soft" : "bg-amber-50 text-amber-900"}`}>
                <Wallet className="h-3 w-3" /> {pkr(budgetFit.budgetPkr)}
              </span>
            )}
          </div>
          <h1 className="mt-1 truncate text-[24px] font-semibold leading-tight">{label(report.recommendation.best, lang)}</h1>
          <p className={`truncate text-xs text-muted ${lang === "ur" ? "font-urdu text-right" : ""}`}>
            {best?.design ? `${best.design.pvKw} kW${best.design.batteryKwhNominal > 0 ? ` · ${best.design.batteryKwhNominal} kWh` : ""} · ` : ""}
            {summary}
          </p>
        </div>
        {onShare && (
          <button type="button" onClick={onShare} className="btn-round h-10 w-10 shrink-0" aria-label={t(lang, "Share", "شیئر")}>
            <Share2 className="h-4 w-4" />
          </button>
        )}
      </section>

      {best && (
        <section className="card no-print rise-2 px-4 pb-4 pt-3">
          <div className="mx-auto max-w-[210px]">
            <ArcGauge value={billCut} minLabel="0%" maxLabel="100%">
              <span className="text-[11px] text-muted">{t(lang, "Saves / year", "سالانہ بچت")}</span>
              <span className="text-[26px] font-semibold leading-none tracking-tight">{pkr(savings)}</span>
              <span className="mt-1.5 rounded-full bg-green-soft px-2.5 py-0.5 text-[11px] font-medium text-green-deep">
                {t(lang, `${Math.round(billCut * 100)}% off bill`, `بل میں ${Math.round(billCut * 100)}% کمی`)}
              </span>
            </ArcGauge>
          </div>
          <div className="-mt-3 grid grid-cols-3 gap-2 text-center">
            <Stat k={t(lang, "Pays back", "واپسی")} v={best.paybackYears !== null ? `${best.paybackYears.toFixed(1)} ${t(lang, "yrs", "سال")}` : "—"} />
            <Stat k={t(lang, "Costs", "لاگت")} v={pkr(best.capexPkr)} />
            <Stat k={t(lang, "10-yr gain", "10 سالہ فائدہ")} v={pkr(best.tenYearNetPkr)} />
          </div>
          {(budgetFit && !budgetFit.fits) || report.recommendation.doSwapsFirst ? (
            <p className={`mt-2 flex items-center gap-2 rounded-2xl px-3 py-1.5 text-[11px] font-medium ${budgetFit && !budgetFit.fits ? "bg-amber-50 text-amber-900" : "bg-green-soft text-green-deep"}`}>
              {budgetFit && !budgetFit.fits ? <Wallet className="h-3.5 w-3.5 shrink-0" /> : <Info className="h-3.5 w-3.5 shrink-0" />}
              <span className="truncate">
                {budgetFit && !budgetFit.fits ? msg(budgetFit.note) : t(lang, "Swap old appliances first.", "پہلے پرانے آلات بدلیں۔")}
              </span>
            </p>
          ) : null}
        </section>
      )}

      {/* Panel switcher */}
      <nav className="no-print no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4" aria-label={t(lang, "Details", "تفصیل")}>
        {panels.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setPanel(p.id)}
            aria-pressed={panel === p.id}
            className={`flex shrink-0 items-center gap-1 rounded-full px-3.5 py-2 text-xs font-semibold transition ${panel === p.id ? "bg-ink text-white" : "bg-card text-muted"}`}
          >
            {p.label}
            {p.badge ? <span className={`rounded-full px-1.5 text-[10px] ${panel === p.id ? "bg-white/20" : "bg-soft"}`}>{p.badge}</span> : null}
          </button>
        ))}
      </nav>

      <div className="no-print">
        {panel === "options" && (
          <div className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-4 pb-1">
            {ranked.map((s) => {
              const isBest = s.kind === report.recommendation.best;
              return (
                <article key={s.kind} className={`w-[180px] shrink-0 snap-start rounded-[22px] p-3.5 ${isBest ? "bg-green" : "bg-card"} ${s.feasible ? "" : "opacity-60"}`}>
                  <h3 className="truncate text-[13px] font-semibold">{label(s.kind, lang)}</h3>
                  <p className={`text-[11px] ${isBest ? "text-ink/70" : "text-muted"}`}>
                    {s.design ? `${s.design.pvKw} kW${s.design.batteryKwhNominal > 0 ? ` · ${s.design.batteryKwhNominal} kWh` : ""}` : "—"}
                  </p>
                  <dl className="mt-2.5 space-y-1 text-[11px]">
                    <Pair k={t(lang, "Saves / yr", "سالانہ بچت")} v={pkr(s.annualNetSavingsPkr)} />
                    <Pair k={t(lang, "Payback", "واپسی")} v={s.paybackYears !== null ? `${s.paybackYears.toFixed(1)} ${t(lang, "yrs", "سال")}` : t(lang, "Never", "کبھی نہیں")} />
                    <Pair k={t(lang, "Backup", "بیک اپ")} v={`${s.energy.outageHoursCoveredPerDay} h`} />
                  </dl>
                </article>
              );
            })}
          </div>
        )}

        {panel === "bill" && report.billSummary && <BillPanel s={report.billSummary} lang={lang} />}

        {panel === "home" && <HomeAndRoof report={report} lang={lang} />}

        {panel === "wins" && (
          <ul className="space-y-1.5">
            {report.swaps.slice(0, 4).map((sw, i) => (
              <li key={i} className="flex items-center justify-between gap-3 rounded-2xl bg-card px-3.5 py-2.5 text-xs">
                <span className="truncate">
                  {sw.quantity}× {applianceName(sw.fromCategory, lang)} → {applianceName(sw.toCategory, lang)}
                </span>
                <span className="shrink-0 text-right">
                  <b className="block text-green-deep">{pkr(sw.pkrSavedPerYear)}/{t(lang, "yr", "سال")}</b>
                  <span className="text-muted">{sw.paybackMonths.toFixed(0)} {t(lang, "mo", "ماہ")}</span>
                </span>
              </li>
            ))}
          </ul>
        )}

        {panel === "quote" && report.quoteAudit && (
          <div className="card space-y-1.5 p-3">
            <div className="flex items-center justify-between px-1 text-xs font-semibold">
              {t(lang, "Safety score", "حفاظتی اسکور")}
              <span className="chip">{report.quoteAudit.safetyScore}/100</span>
            </div>
            {report.quoteAudit.findings.slice(0, 4).map((f, i) => (
              <p key={i} className={`rounded-xl px-3 py-2 text-xs ${f.severity === "critical" ? "bg-red-50 text-red-900" : f.severity === "warning" ? "bg-amber-50 text-amber-900" : "bg-soft"}`}>
                {msg(f.message)}
              </p>
            ))}
          </div>
        )}

        {panel === "alerts" && (
          <div className="space-y-1.5">
            {alerts.map((r, i) => (
              <div key={i} className={`flex items-center gap-2.5 rounded-2xl px-3.5 py-2.5 text-xs font-medium ${r.severity === "block" ? "bg-red-50 text-red-900" : "bg-amber-50 text-amber-900"}`}>
                {r.severity === "block" ? <OctagonAlert className="h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
                <span className={lang === "ur" && r.message.ur ? "font-urdu text-right" : ""}>{msg(r.message)}</span>
              </div>
            ))}
            {report.billCheck && report.billCheck.status !== "ok" && (
              <div className="rounded-2xl bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">{report.billCheck.issues.slice(0, 2).join(" · ")}</div>
            )}
          </div>
        )}

        {panel === "job" && report.jobSheet && (
          <div className="card max-h-[44dvh] overflow-y-auto p-3">
            <JobSheetPrint jobSheet={report.jobSheet} city={report.site.city} lang={lang} />
          </div>
        )}
      </div>

      {/* Printing still includes the job sheet */}
      {report.jobSheet && (
        <div className="hidden print:block">
          <JobSheetPrint jobSheet={report.jobSheet} city={report.site.city} lang={lang} />
        </div>
      )}
    </div>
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

const MONTH_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_UR = ["جنوری", "فروری", "مارچ", "اپریل", "مئی", "جون", "جولائی", "اگست", "ستمبر", "اکتوبر", "نومبر", "دسمبر"];
const monthName = (ym: string, lang: Language) => (lang === "ur" ? MONTH_UR : MONTH_EN)[Number(ym.slice(5, 7)) - 1] ?? ym;

/** What the bill says: units, heaviest month, peak/off-peak, when to use / avoid, top tips. */
export function BillPanel({ s, lang }: { s: NonNullable<AuditReport["billSummary"]>; lang: Language }) {
  const max = Math.max(1, ...s.months.map((m) => m.units));
  const msg = (m: { en: string; ur?: string }) => (lang === "ur" && m.ur ? m.ur : m.en);
  return (
    <div className="card space-y-2.5 p-3">
      <div className="grid grid-cols-3 gap-2 text-center">
        <Stat k={t(lang, "This month", "اس ماہ")} v={`${s.units} ${t(lang, "units", "یونٹ")}`} />
        <Stat k={t(lang, "Average", "اوسط")} v={`${s.avgUnits}`} />
        <Stat k={t(lang, "Heaviest", "سب سے زیادہ")} v={`${monthName(s.highest.month, lang)} · ${s.highest.units}`} />
      </div>

      {s.months.length > 1 && (
        <div aria-label={t(lang, "Units by month", "ماہانہ یونٹ")}>
          <div className="flex h-12 items-end gap-1">
            {s.months.map((m) => (
              <div
                key={m.month}
                title={`${monthName(m.month, lang)}: ${m.units}`}
                className={`flex-1 rounded-t-md ${m.month === s.highest.month ? "bg-green-deep" : m.month === s.month ? "bg-green" : "bg-line"}`}
                style={{ height: `${Math.max(6, (m.units / max) * 100)}%` }}
              />
            ))}
          </div>
          <div className="mt-0.5 flex gap-1 text-center text-[9px] text-muted">
            {s.months.map((m) => (
              <span key={m.month} className="flex-1">
                {monthName(m.month, "en").slice(0, 1)}
              </span>
            ))}
          </div>
        </div>
      )}

      {s.tou && (
        <p className="text-[11px] text-muted">
          {t(lang, `Peak ${s.tou.peakUnits} · Off-peak ${s.tou.offPeakUnits} units`, `پیک ${s.tou.peakUnits} · آف پیک ${s.tou.offPeakUnits} یونٹ`)}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2 text-[11px] font-semibold">
        <div className="rounded-xl bg-green-soft px-2.5 py-1.5 text-green-deep">
          <div className="text-[10px] font-medium opacity-80">{t(lang, "Best time", "بہترین وقت")}</div>
          {msg(s.best)}
        </div>
        <div className="rounded-xl bg-red-50 px-2.5 py-1.5 text-red-800">
          <div className="text-[10px] font-medium opacity-80">{t(lang, "Avoid", "پرہیز")}</div>
          {msg(s.avoid)}
        </div>
      </div>

      {s.tips.slice(0, 2).map((tip, i) => (
        <p key={i} className={`flex gap-1.5 text-[11px] leading-snug text-ink/80 ${lang === "ur" ? "font-urdu text-right" : ""}`}>
          <Info className="mt-0.5 h-3 w-3 shrink-0 text-green-deep" />
          {msg(tip)}
        </p>
      ))}
    </div>
  );
}
