"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Scale,
  Sparkles,
  TrendingDown,
  Zap,
  ShieldCheck,
} from "lucide-react";
import type { AuditReport, Language, ScenarioKind } from "@/contracts";
import { JobSheetPrint } from "./JobSheetPrint";

const SCENARIO_LABELS: Record<ScenarioKind, { en: string; ur: string }> = {
  status_quo: { en: "Status Quo (Grid Only)", ur: "موجودہ گرڈ بل" },
  appliance_swaps_only: { en: "Swap Old Fans / Appliances First", ur: "پرانے پنکھے/آلات بدلیں" },
  on_grid_net_billing: { en: "On-Grid (2026 Net Billing @ Rs 8.13)", ur: "آن گرڈ سولر (نیٹ بلنگ)" },
  hybrid_tubular: { en: "Hybrid + Tubular Battery", ur: "ہائبرڈ + ٹیوبلر بیٹری" },
  hybrid_lithium: { en: "Hybrid + LiFePO4 Lithium", ur: "ہائبرڈ + لیتھیم بیٹری" },
  generator_only: { en: "Petrol / Fuel Generator", ur: "پیٹرول جنریٹر" },
};

interface ReportViewProps {
  report: AuditReport;
  lang: Language;
}

export function ReportView({ report, lang }: ReportViewProps) {
  const bestScenario = report.scenarios.find((s) => s.kind === report.recommendation.best);

  return (
    <div className="space-y-4">
      {/* Recommendation Hero */}
      <div className="rounded-2xl border-2 border-emerald-600/30 bg-gradient-to-br from-emerald-50 via-white to-amber-50/40 p-5 shadow-xs no-print">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-700 px-3 py-1 text-[11px] font-bold text-white">
              <Sparkles className="h-3 w-3" />
              Solar AI Recommended Plan ({report.provider.toUpperCase()})
            </div>
            <h2 className="mt-2 text-xl font-extrabold text-[#0F1E1A]">
              {lang === "ur"
                ? SCENARIO_LABELS[report.recommendation.best].ur
                : SCENARIO_LABELS[report.recommendation.best].en}
            </h2>
            <p className="mt-1 text-xs text-zinc-700">
              {lang === "ur" && report.recommendation.rationale.ur
                ? report.recommendation.rationale.ur
                : report.recommendation.rationale.en}
            </p>
          </div>

          {bestScenario && (
            <div className="grid grid-cols-2 gap-2 text-right font-mono">
              <div className="rounded-xl border border-[#E5E1D8] bg-white px-3 py-2">
                <div className="text-[10px] uppercase text-zinc-500">Payback</div>
                <div className="text-base font-extrabold text-emerald-700">
                  {bestScenario.paybackYears !== null
                    ? `${bestScenario.paybackYears.toFixed(1)} yrs`
                    : "N/A"}
                </div>
                {bestScenario.paybackDays !== null && (
                  <div className="text-[10px] text-zinc-500">{bestScenario.paybackDays} days</div>
                )}
              </div>
              <div className="rounded-xl border border-[#E5E1D8] bg-white px-3 py-2">
                <div className="text-[10px] uppercase text-zinc-500">10-Yr Net Gain</div>
                <div className="text-base font-extrabold text-[#0F1E1A]">
                  Rs {Math.round(bestScenario.tenYearNetPkr / 1000).toLocaleString()}k
                </div>
                <div className="text-[10px] text-zinc-500">
                  Capex Rs {Math.round(bestScenario.capexPkr / 1000).toLocaleString()}k
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Summary prose */}
        <div className="mt-3 rounded-xl border border-[#E5E1D8] bg-white/90 p-3 text-xs text-zinc-800">
          <p>{report.summary.en}</p>
          {lang === "ur" && report.summary.ur && (
            <p className="font-urdu mt-2 text-right text-sm text-[#0F1E1A]">{report.summary.ur}</p>
          )}
        </div>

        {/* Verifier & Provenance Badges */}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono font-semibold ${
              report.verifier.passed
                ? "bg-emerald-100 text-emerald-900"
                : "bg-amber-100 text-amber-900"
            }`}
          >
            <ShieldCheck className="h-3 w-3" />
            Verifier {report.verifier.passed ? "PASS" : "WARN"} ({report.verifier.rounds} round
            {report.verifier.rounds === 1 ? "" : "s"})
          </span>
          <span className="rounded-full border border-[#E5E1D8] bg-white px-2.5 py-0.5 font-mono text-zinc-600">
            Solar: {report.solar.source} ({report.solar.provenance})
          </span>
          <span className="rounded-full border border-[#E5E1D8] bg-white px-2.5 py-0.5 font-mono text-zinc-600">
            Load: {report.load.monthlyKwhSource} · Daytime{" "}
            {Math.round(report.load.daytimeShare * 100)}%
          </span>
          {report.recommendation.doSwapsFirst && (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-semibold text-amber-900">
              Tip: Swap old fans/appliances BEFORE sizing solar
            </span>
          )}
        </div>
      </div>

      {/* Bill Cross-Check & NEPRA 2026 Rules */}
      <div className="grid gap-4 md:grid-cols-2 no-print">
        {report.billCheck && (
          <div className="rounded-2xl border border-[#E5E1D8] bg-white p-4 shadow-xs">
            <h3 className="flex items-center gap-2 text-sm font-bold text-[#0F1E1A]">
              <Scale className="h-4 w-4 text-amber-600" />
              Bill Arithmetic Sanity Check
            </h3>
            <div className="mt-2 flex items-center gap-2 font-mono text-xs">
              <span
                className={`rounded-full px-2 py-0.5 font-bold uppercase ${
                  report.billCheck.status === "ok"
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-amber-100 text-amber-900"
                }`}
              >
                {report.billCheck.status}
              </span>
              {report.billCheck.printedAmountPkr !== undefined && (
                <span>Printed: Rs {report.billCheck.printedAmountPkr.toLocaleString()}</span>
              )}
              {report.billCheck.recomputedAmountPkr !== undefined && (
                <span>
                  Recomputed: Rs {Math.round(report.billCheck.recomputedAmountPkr).toLocaleString()}
                </span>
              )}
            </div>
            {report.billCheck.issues.length > 0 && (
              <ul className="mt-2 list-disc pl-4 text-xs text-zinc-600">
                {report.billCheck.issues.map((iss, i) => (
                  <li key={i}>{iss}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="rounded-2xl border border-[#E5E1D8] bg-white p-4 shadow-xs">
          <h3 className="flex items-center gap-2 text-sm font-bold text-[#0F1E1A]">
            <Zap className="h-4 w-4 text-amber-600" />
            NEPRA 2026 Prosumer Rules
          </h3>
          <div className="mt-2 space-y-2">
            {report.rules.map((r, i) => (
              <div
                key={i}
                className={`rounded-xl border p-2.5 text-xs ${
                  r.severity === "block"
                    ? "border-red-200 bg-red-50 text-red-950"
                    : r.severity === "warn"
                      ? "border-amber-200 bg-amber-50 text-amber-950"
                      : "border-[#E5E1D8] bg-[#FAF8F4] text-zinc-800"
                }`}
              >
                <div className="flex items-center justify-between font-mono text-[10px] font-bold opacity-75">
                  <span>{r.code}</span>
                  <span>{r.sourceRef}</span>
                </div>
                <p className="mt-0.5 font-semibold">
                  {lang === "ur" && r.message.ur ? r.message.ur : r.message.en}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* High-ROI Appliance Swaps */}
      {report.swaps.length > 0 && (
        <div className="rounded-2xl border border-[#E5E1D8] bg-white p-4 shadow-xs no-print">
          <h3 className="flex items-center gap-2 text-sm font-bold text-[#0F1E1A]">
            <TrendingDown className="h-4 w-4 text-emerald-600" />
            High-ROI Appliance Swaps (Fix Waste Before Buying Panels)
          </h3>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {report.swaps.map((sw, i) => (
              <div key={i} className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-xs">
                <div className="font-bold text-[#0F1E1A]">
                  {sw.quantity}× {sw.fromCategory.replace(/_/g, " ")} →{" "}
                  {sw.toCategory.replace(/_/g, " ")}
                </div>
                <div className="mt-1 font-mono text-zinc-700">
                  Cost: Rs {sw.costPkr.toLocaleString()} · Saves{" "}
                  <strong className="text-emerald-700">
                    Rs {Math.round(sw.pkrSavedPerYear).toLocaleString()}/yr
                  </strong>{" "}
                  ({Math.round(sw.kwhSavedPerYear)} kWh)
                </div>
                <div className="mt-1 font-mono text-[11px] font-bold text-emerald-800">
                  Payback: {sw.paybackMonths.toFixed(1)} months
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6-Scenario Financial Comparison Table */}
      <div className="rounded-2xl border border-[#E5E1D8] bg-white p-4 shadow-xs no-print">
        <h3 className="text-sm font-bold text-[#0F1E1A]">
          6-Scenario Financial &amp; Outage Comparison (2026 Net Billing @ Rs 8.13/kWh)
        </h3>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5E1D8] text-[11px] uppercase text-zinc-500">
                <th className="py-2 pr-3">Scenario</th>
                <th className="py-2 px-2">Size</th>
                <th className="py-2 px-2">Capex</th>
                <th className="py-2 px-2">Net Savings/yr</th>
                <th className="py-2 px-2">Payback</th>
                <th className="py-2 px-2">Self-Use</th>
                <th className="py-2 px-2">Outage Cover</th>
                <th className="py-2 pl-2">10-Yr Net</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE4] font-mono">
              {report.scenarios.map((s) => {
                const isBest = s.kind === report.recommendation.best;
                return (
                  <tr
                    key={s.kind}
                    className={isBest ? "bg-emerald-50/70 font-semibold" : "hover:bg-zinc-50"}
                  >
                    <td className="py-2.5 pr-3 font-sans">
                      <div className="flex items-center gap-1.5">
                        {isBest && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />}
                        {!s.feasible && (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                        )}
                        <span className="font-semibold text-[#0F1E1A]">
                          {SCENARIO_LABELS[s.kind].en}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-2">
                      {s.design
                        ? `${s.design.pvKw}kW${
                            s.design.batteryKwhNominal > 0
                              ? ` + ${s.design.batteryKwhNominal}kWh`
                              : ""
                          }`
                        : "—"}
                    </td>
                    <td className="py-2.5 px-2">Rs {Math.round(s.capexPkr).toLocaleString()}</td>
                    <td className="py-2.5 px-2 text-emerald-700">
                      Rs {Math.round(s.annualNetSavingsPkr).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-2">
                      {s.paybackDays !== null
                        ? `${s.paybackDays}d (${s.paybackYears?.toFixed(1)}y)`
                        : "Never"}
                    </td>
                    <td className="py-2.5 px-2">
                      {Math.round(s.energy.selfConsumptionRatio * 100)}%
                    </td>
                    <td className="py-2.5 px-2">{s.energy.outageHoursCoveredPerDay}h/day</td>
                    <td className="py-2.5 pl-2">
                      Rs {Math.round(s.tenYearNetPkr).toLocaleString()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Printable Bilingual Welder & Electrician Job Sheet */}
      {report.jobSheet && (
        <JobSheetPrint jobSheet={report.jobSheet} city={report.site.city} lang={lang} />
      )}
    </div>
  );
}
