"use client";

import { useState } from "react";
import { Printer, Volume2, VolumeX, Wrench } from "lucide-react";
import type { JobSheet, Language } from "@/contracts";

interface JobSheetPrintProps {
  jobSheet: JobSheet;
  city?: string;
  lang: Language;
}

export function JobSheetPrint({ jobSheet, city, lang }: JobSheetPrintProps) {
  const [speaking, setSpeaking] = useState(false);

  function toggleSpeak() {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const text =
      `Solar AI Contractor Job Sheet${city ? ` for ${city}` : ""}. ` +
      `Install ${jobSheet.panelCount} panels of ${jobSheet.panelWatt} watts at ${jobSheet.tiltDeg} degrees tilt ` +
      `facing ${jobSheet.azimuthDeg} degrees. Minimum frame height ${jobSheet.minFrameHeightM} meters. ` +
      `Inverter: ${jobSheet.inverter}. ` +
      `Use ${jobSheet.dcCableMm2} millimeter DC cable, ${jobSheet.dcBreakerA} amp DC breaker, ` +
      `${jobSheet.spdRequired ? "mandatory DC SPD surge protector, " : ""}` +
      `and ${jobSheet.earthing.en}.`;

    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 0.96;
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utter);
  }

  return (
    <div className="print-only-sheet rounded-[24px] bg-card p-0 sm:p-1">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <div>
          <div className="flex items-center gap-2 text-base font-semibold text-ink">
            <Wrench className="h-4 w-4 text-green-deep" />
            <span>Job sheet</span>
            <span className="font-urdu text-sm font-semibold text-green-deep">جاب شیٹ</span>
          </div>
          {city && <p className="text-xs text-muted">{city}</p>}
        </div>

        <div className="flex items-center gap-2 no-print">
          <button
            type="button"
            onClick={toggleSpeak}
            className="inline-flex items-center gap-1.5 rounded-2xl border border-line bg-soft px-3 py-2 text-xs font-semibold text-ink hover:bg-soft"
          >
            {speaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            {speaking ? "Stop" : "Listen"}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-2xl bg-ink px-3.5 py-2 text-xs font-semibold text-white hover:bg-ink/90"
          >
            <Printer className="h-3.5 w-3.5" />
            Print
          </button>
        </div>
      </div>

      {/* Spec Grid */}
      <div className="mt-4 grid grid-cols-2 gap-2.5">
        <div className="rounded-2xl bg-soft p-3">
          <div className="text-[11px] font-semibold text-muted">Panels / پینلز</div>
          <div className="mt-0.5 tabular-nums text-sm font-semibold text-ink">
            {jobSheet.panelCount} × {jobSheet.panelWatt}W
          </div>
        </div>
        <div className="rounded-2xl bg-soft p-3">
          <div className="text-[11px] font-semibold text-muted">Tilt &amp; Facing / جھکاؤ</div>
          <div className="mt-0.5 tabular-nums text-sm font-semibold text-ink">
            {jobSheet.tiltDeg}° / {jobSheet.azimuthDeg}°
          </div>
        </div>
        <div className="rounded-2xl bg-soft p-3">
          <div className="text-[11px] font-semibold text-muted">Min Frame Height / اونچائی</div>
          <div className="mt-0.5 tabular-nums text-sm font-semibold text-green-deep">
            ≥ {jobSheet.minFrameHeightM} m
          </div>
        </div>
        <div className="rounded-2xl bg-soft p-3">
          <div className="text-[11px] font-semibold text-muted">Inverter / انورٹر</div>
          <div className="mt-0.5 text-xs font-semibold text-ink">{jobSheet.inverter}</div>
        </div>
      </div>

      <div className="mt-3 grid gap-2.5">
        <div className="rounded-2xl border border-line p-3 text-xs">
          <div className="font-semibold text-ink">Wiring & breakers</div>
          <ul className="mt-1.5 space-y-1 tabular-nums text-zinc-700">
            <li>
              DC Cable: <strong>{jobSheet.dcCableMm2} mm²</strong> TUV XLPO · Breaker:{" "}
              <strong>{jobSheet.dcBreakerA} A DC</strong>
            </li>
            <li>
              AC Cable: <strong>{jobSheet.acCableMm2} mm²</strong> · Breaker:{" "}
              <strong>{jobSheet.acBreakerA} A AC</strong>
            </li>
            <li>
              DC SPD (1000V Type-2):{" "}
              <strong className={jobSheet.spdRequired ? "text-red-700" : ""}>
                {jobSheet.spdRequired ? "MANDATORY" : "Optional"}
              </strong>
            </li>
            {jobSheet.battery && <li>Battery: {jobSheet.battery}</li>}
          </ul>
        </div>

        <div className="rounded-2xl border border-line p-3 text-xs">
          <div className="font-semibold text-ink">Earthing (ارتھنگ)</div>
          <p className="mt-1 text-zinc-700">{jobSheet.earthing.en}</p>
          {jobSheet.earthing.ur && (
            <p className="font-urdu mt-1 text-right text-zinc-800">{jobSheet.earthing.ur}</p>
          )}
        </div>
      </div>

      {/* Bilingual Numbered Steps */}
      <div className="mt-4">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted">
          Checklist
        </div>
        <ol className="mt-2 space-y-2">
          {jobSheet.steps.map((step, idx) => (
            <li
              key={idx}
              className="flex flex-col gap-1 rounded-2xl border border-line bg-soft px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="font-medium text-ink">
                <strong className="mr-1.5 tabular-nums text-green-deep">{idx + 1}.</strong>
                {step.en}
              </span>
              {step.ur && (
                <span
                  className={`font-urdu text-right text-zinc-800 ${
                    lang === "ur" ? "text-sm font-semibold" : "text-xs"
                  }`}
                >
                  {step.ur}
                </span>
              )}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
