"use client";

import { useState } from "react";
import { AlertTriangle, ChevronDown, Info, OctagonAlert, Share2, ShieldCheck } from "lucide-react";
import type { AuditReport, Language, ScenarioKind } from "@/contracts";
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

const label = (k: ScenarioKind, lang: Language) => (lang === "ur" ? SCENARIO_LABELS[k].ur : SCENARIO_LABELS[k].en);

export function ReportView({ report, lang, onShare }: { report: AuditReport; lang: Language; onShare?: () => void }) {
  const best = report.scenarios.find((s) => s.kind === report.recommendation.best);
  const billCut = best && best.annualGridBillBeforePkr > 0 ? Math.min(1, Math.max(0, 1 - best.annualGridBillAfterPkr / best.annualGridBillBeforePkr)) : 0;
  const [more, setMore] = useState(false);
  const savings = useCountUp(best ? Math.max(0, best.annualNetSavingsPkr) : 0);
  const alerts = report.rules.filter((r) => r.severity !== "info");
  const ranked = report.recommendation.ranking
    .map((k) => report.scenarios.find((s) => s.kind === k))
    .filter((s): s is NonNullable<typeof s> => !!s && s.kind !== "status_quo");
  const summary = lang === "ur" && report.summary.ur ? report.summary.ur : report.summary.en;

  return (
    <div className="space-y-4">
      {/* Hero result */}
      <section className="no-print rise">
        <div className="inline-flex items-center gap-2 rounded-full bg-green px-4 py-2 text-[13px] font-medium">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-card">
            <ShieldCheck className="h-3 w-3 text-green-deep" />
          </span>
          {t(lang, "Best for your home", "آپ کے گھر کے لیے بہترین")}
        </div>
        <h1 className="mt-4 text-[30px] font-semibold leading-tight">{label(report.recommendation.best, lang)}</h1>
        {best?.design && (
          <p className="mt-1 text-sm text-muted">
            {best.design.pvKw} kW{best.design.batteryKwhNominal > 0 ? ` · ${best.design.batteryKwhNominal} kWh` : ""}
          </p>
        )}
      </section>

      {best && (
        <section className="card no-print rise-2 pt-6">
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
        </section>
      )}

      {/* Summary */}
      <section className="card no-print rise-3">
        <p className={`text-[15px] leading-relaxed ${more ? "" : "line-clamp-3"} ${lang === "ur" ? "font-urdu text-right" : ""}`}>{summary}</p>
        {summary.length > 160 && (
          <button type="button" onClick={() => setMore((m) => !m)} className="mt-2 text-xs font-semibold text-green-deep">
            {more ? t(lang, "Less", "کم") : t(lang, "Read more", "مزید")}
          </button>
        )}
        {report.recommendation.doSwapsFirst && (
          <p className="mt-3 flex items-center gap-2 rounded-2xl bg-green-soft px-3 py-2 text-xs font-medium text-green-deep">
            <Info className="h-4 w-4 shrink-0" /> {t(lang, "Swap old appliances first — you'll need less solar.", "پہلے پرانے آلات بدلیں — کم سولر لگے گا۔")}
          </p>
        )}
      </section>

      {/* Alerts */}
      {alerts.length > 0 && (
        <section className="no-print space-y-2">
          {alerts.map((r, i) => (
            <div key={i} className={`flex items-start gap-3 rounded-[22px] p-4 text-sm ${r.severity === "block" ? "bg-red-50 text-red-900" : "bg-amber-50 text-amber-900"}`}>
              {r.severity === "block" ? <OctagonAlert className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
              <span className={lang === "ur" && r.message.ur ? "font-urdu text-right" : ""}>{lang === "ur" && r.message.ur ? r.message.ur : r.message.en}</span>
            </div>
          ))}
        </section>
      )}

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
