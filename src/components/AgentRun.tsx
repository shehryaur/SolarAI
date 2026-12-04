"use client";

import { useMemo, useState } from "react";
import { Check, ChevronDown, Minus, Plus, RotateCcw } from "lucide-react";
import { Bill, type AgentEvent, type AgentQuestion, type AnswerValue, type Language } from "@/contracts";
import { summarizeBill } from "@/engine/billsummary";
import { BillPanel } from "./ReportView";
import { SunBigArt } from "./ui/Art";
import { Progress, Tile, t } from "./ui/kit";
import { AgentTracePanel } from "./AgentTracePanel";

const STAGES: Array<{ en: string; ur: string; tools: string[] }> = [
  { en: "Reading your bill", ur: "بل پڑھ رہے ہیں", tools: ["read_bill_photo", "identify_appliances", "set_facts", "read_quote"] },
  { en: "Measuring sunlight", ur: "دھوپ کی پیمائش", tools: ["get_solar_resource", "scan_roof_photos", "compute_shading"] },
  { en: "Understanding your usage", ur: "آپ کا استعمال", tools: ["analyze_load"] },
  { en: "Checking NEPRA rules", ur: "نیپرا قواعد", tools: ["check_rules"] },
  { en: "Comparing options", ur: "آپشنز کا موازنہ", tools: ["run_scenarios", "audit_quote", "lookup_market"] },
  { en: "Double-checking numbers", ur: "اعداد کی تصدیق", tools: ["__verifier"] },
];

function stageProgress(events: AgentEvent[]) {
  let furthest = -1;
  for (const ev of events) {
    const tool = ev.type === "tool_call" || ev.type === "tool_result" ? ev.tool : ev.type === "verifier" ? "__verifier" : null;
    if (!tool) continue;
    const i = STAGES.findIndex((s) => s.tools.includes(tool));
    if (i > furthest) furthest = i;
  }
  const finished = events.some((e) => e.type === "report");
  return { current: finished ? STAGES.length : Math.max(0, furthest), finished };
}

export function AgentRun({
  events,
  running,
  questions,
  error,
  lang,
  onAnswer,
  onRetry,
}: {
  events: AgentEvent[];
  running: boolean;
  questions: AgentQuestion[];
  error: string | null;
  lang: Language;
  onAnswer: (a: Record<string, AnswerValue>) => void;
  onRetry: () => void;
}) {
  const { current } = stageProgress(events);
  // As soon as the bill photo is read, summarise it (same engine the report uses).
  const billSummary = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if (e.type === "tool_result" && e.tool === "read_bill_photo" && e.ok) {
        const parsed = Bill.safeParse((e.output as { bill?: unknown } | undefined)?.bill);
        if (parsed.success) return summarizeBill(parsed.data, { hasSolar: false, monthIndex: new Date().getMonth() });
      }
    }
    return null;
  }, [events]);
  const [showTrace, setShowTrace] = useState(false);
  const asking = questions.length > 0 && !running;

  return (
    <div className="space-y-5">
      {asking ? (
        <QuestionCards questions={questions} lang={lang} onSubmit={onAnswer} />
      ) : (
        <>
          {billSummary && !error ? (
            // Bill read: show it right away while the rest of the audit runs.
            <div className="rise space-y-3">
              <div className="flex items-center gap-3">
                <SunBigArt className="h-12 w-12 shrink-0" />
                <div className="min-w-0 flex-1">
                  <h1 className="text-[18px] font-semibold leading-tight">{t(lang, "Your bill", "آپ کا بل")}</h1>
                  <Progress value={current / STAGES.length} label={t(lang, "Audit running", "آڈٹ جاری")} />
                </div>
              </div>
              <BillPanel s={billSummary} lang={lang} />
            </div>
          ) : (
          <>
          <div className="rise flex flex-col items-center pt-2 text-center">
            <SunBigArt className="h-40 w-40" />
            <h1 className="mt-4 text-[28px] font-semibold leading-tight">
              {error ? t(lang, "Something went wrong", "کچھ غلط ہو گیا") : t(lang, "Checking your home", "آپ کے گھر کا جائزہ")}
            </h1>
          </div>

          {error ? (
            <div className="card rise-2 space-y-4 text-center">
              <p className="text-sm text-muted">{error}</p>
              <button type="button" className="btn w-full" onClick={onRetry}>
                <RotateCcw className="h-4 w-4" /> {t(lang, "Try again", "دوبارہ کوشش")}
              </button>
            </div>
          ) : (
            <div className="rise-2 space-y-4">
              <Progress value={current / STAGES.length} label={t(lang, "Your audit", "آپ کا آڈٹ")} />
              <ul className="card space-y-1 p-3">
                {STAGES.map((s, i) => {
                  const done = i < current;
                  const active = i === current && running;
                  return (
                    <li key={s.en} className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 transition ${active ? "bg-green-soft" : ""}`}>
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                          done ? "bg-green text-ink" : active ? "bg-ink text-white" : "bg-soft text-muted"
                        }`}
                      >
                        {done ? <Check className="h-4 w-4" /> : i + 1}
                      </span>
                      <span className={`text-sm ${done || active ? "text-ink" : "text-muted"}`}>{lang === "ur" ? s.ur : s.en}</span>
                      {active && <span className="shimmer ml-auto h-2 w-12 rounded-full" />}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          </>
          )}
        </>
      )}

      {events.length > 0 && (
        <div className="no-print">
          <button type="button" onClick={() => setShowTrace((s) => !s)} className="mx-auto flex items-center gap-1 text-xs font-medium text-muted">
            {t(lang, "Agent log", "ایجنٹ لاگ")} <ChevronDown className={`h-3.5 w-3.5 transition ${showTrace ? "rotate-180" : ""}`} />
          </button>
          {showTrace && (
            <div className="mt-3">
              <AgentTracePanel events={events} running={running} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function QuestionCards({ questions, lang, onSubmit }: { questions: AgentQuestion[]; lang: Language; onSubmit: (a: Record<string, AnswerValue>) => void }) {
  const [draft, setDraft] = useState<Record<string, AnswerValue>>(() => {
    const d: Record<string, AnswerValue> = {};
    for (const q of questions) if (q.suggested !== undefined) d[q.id] = q.suggested;
    return d;
  });
  const ready = questions.every((q) => draft[q.id] !== undefined && draft[q.id] !== "");
  const set = (id: string, v: AnswerValue) => setDraft((d) => ({ ...d, [id]: v }));

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSubmit(draft);
      }}
    >
      <h1 className="rise text-[28px] font-semibold leading-tight">{t(lang, "A few quick questions", "چند فوری سوالات")}</h1>
      {questions.map((q, qi) => {
        const val = draft[q.id];
        const prompt = lang === "ur" && q.prompt.ur ? q.prompt.ur : q.prompt.en;
        return (
          <fieldset key={q.id} className={`card space-y-3 ${qi === 0 ? "rise-2" : "rise-3"}`}>
            <legend className="sr-only">{prompt}</legend>
            <p className={`text-[15px] font-medium ${lang === "ur" ? "font-urdu text-right" : ""}`}>{prompt}</p>
            {q.kind === "choice" && q.options ? (
              <div className="grid grid-cols-2 gap-2">
                {q.options.map((o) => (
                  <Tile key={o.value} on={val === o.value} onClick={() => set(q.id, o.value)} className="bg-soft py-3">
                    {lang === "ur" && o.label.ur ? o.label.ur : o.label.en}
                  </Tile>
                ))}
              </div>
            ) : q.kind === "confirm" ? (
              <div className="grid grid-cols-2 gap-2">
                <Tile on={val === true} onClick={() => set(q.id, true)} className="bg-soft py-3">{t(lang, "Yes", "ہاں")}</Tile>
                <Tile on={val === false} onClick={() => set(q.id, false)} className="bg-soft py-3">{t(lang, "No", "نہیں")}</Tile>
              </div>
            ) : q.kind === "number" ? (
              <div className="flex items-center gap-2">
                <button type="button" className="btn-round bg-soft" aria-label="Decrease" onClick={() => set(q.id, Math.max(0, Number(val ?? 0) - 1))}>
                  <Minus className="h-4 w-4" />
                </button>
                <div className="relative flex-1">
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    value={val === undefined ? "" : String(val)}
                    onChange={(e) => set(q.id, e.target.value === "" ? "" : Number(e.target.value))}
                    className="field bg-soft text-center text-lg font-semibold"
                    aria-label={prompt}
                  />
                  {q.unit && <span className="pointer-events-none absolute right-5 top-1/2 -translate-y-1/2 text-sm text-muted">{q.unit}</span>}
                </div>
                <button type="button" className="btn-round bg-soft" aria-label="Increase" onClick={() => set(q.id, Number(val ?? 0) + 1)}>
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <input type="text" value={String(val ?? "")} onChange={(e) => set(q.id, e.target.value)} className="field bg-soft" aria-label={prompt} />
            )}
          </fieldset>
        );
      })}
      <button type="submit" disabled={!ready} className="btn w-full">
        {t(lang, "Continue", "جاری رکھیں")}
      </button>
    </form>
  );
}
