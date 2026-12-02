"use client";

import { useState } from "react";
import {
  Bot,
  CheckCircle2,
  Cpu,
  HelpCircle,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wrench,
} from "lucide-react";
import type { AgentEvent, AgentQuestion, AnswerValue, Language } from "@/contracts";

interface AgentTracePanelProps {
  events: AgentEvent[];
  running: boolean;
  awaitingQuestions: AgentQuestion[];
  onSubmitAnswers: (answers: Record<string, AnswerValue>) => void;
  lang: Language;
}

export function AgentTracePanel({
  events,
  running,
  awaitingQuestions,
  onSubmitAnswers,
  lang,
}: AgentTracePanelProps) {
  const [draftAnswers, setDraftAnswers] = useState<Record<string, AnswerValue>>({});

  function setAnswer(qId: string, val: AnswerValue) {
    setDraftAnswers((prev) => ({ ...prev, [qId]: val }));
  }

  function handleResume(e: React.FormEvent) {
    e.preventDefault();
    const resolved: Record<string, AnswerValue> = {};
    for (const q of awaitingQuestions) {
      if (draftAnswers[q.id] !== undefined) {
        resolved[q.id] = draftAnswers[q.id];
      } else if (q.suggested !== undefined) {
        resolved[q.id] = q.suggested;
      } else if (q.kind === "confirm") {
        resolved[q.id] = true;
      } else if (q.options?.[0]) {
        resolved[q.id] = q.options[0].value;
      }
    }
    onSubmitAnswers(resolved);
  }

  return (
    <div className="rounded-2xl border border-[#E5E1D8] bg-[#0F1E1A] p-4 text-zinc-100 shadow-sm no-print">
      <div className="flex items-center justify-between border-b border-white/10 pb-3">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-amber-400" />
          <h3 className="text-sm font-bold text-white">
            {lang === "ur" ? "لائیو ایجنٹ ایکشن ٹریس" : "Live Agent Execution Trace"}
          </h3>
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px]">
          {running ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-amber-300">
              <Loader2 className="h-3 w-3 animate-spin" /> Running tools &amp; verifier
            </span>
          ) : events.length > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-emerald-300">
              <CheckCircle2 className="h-3 w-3" /> {events.length} events
            </span>
          ) : (
            <span className="text-zinc-400">Idle</span>
          )}
        </div>
      </div>

      {events.length === 0 ? (
        <div className="py-6 text-center text-xs text-zinc-400">
          Click <strong className="text-amber-300">&ldquo;Run Solar AI Audit&rdquo;</strong> to watch
          vision extraction, NASA POWER solar lookup, NEPRA 2026 rules, and the deterministic
          verifier loop execute live.
        </div>
      ) : (
        <div className="mt-3 max-h-80 space-y-2 overflow-y-auto pr-1 font-mono text-xs">
          {events.map((ev, idx) => {
            if (ev.type === "started") {
              return (
                <div key={idx} className="flex items-center gap-2 text-emerald-300">
                  <Cpu className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Audit <strong>{ev.auditId}</strong> started via{" "}
                    <span className="uppercase">{ev.provider}</span>
                  </span>
                </div>
              );
            }
            if (ev.type === "thinking") {
              return (
                <div key={idx} className="rounded-lg bg-white/5 px-2.5 py-1.5 text-zinc-300">
                  {ev.text}
                </div>
              );
            }
            if (ev.type === "tool_call") {
              return (
                <div key={idx} className="flex items-start gap-2 text-amber-300">
                  <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span className="break-all">
                    call <strong>{ev.tool}</strong>(
                    <span className="text-zinc-400">
                      {JSON.stringify(ev.input).slice(0, 120)}
                      {JSON.stringify(ev.input).length > 120 ? "…" : ""}
                    </span>
                    )
                  </span>
                </div>
              );
            }
            if (ev.type === "tool_result") {
              return (
                <div
                  key={idx}
                  className={`flex items-start justify-between gap-2 rounded-lg px-2.5 py-1.5 ${
                    ev.ok ? "bg-emerald-950/60 text-emerald-200" : "bg-red-950/60 text-red-200"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      <strong>{ev.tool}</strong>: {ev.summary}
                    </span>
                  </div>
                  <span className="shrink-0 text-[10px] opacity-75">{ev.durationMs}ms</span>
                </div>
              );
            }
            if (ev.type === "verifier") {
              return (
                <div
                  key={idx}
                  className={`rounded-lg border px-2.5 py-2 ${
                    ev.passed
                      ? "border-emerald-500/40 bg-emerald-950/50 text-emerald-200"
                      : "border-amber-500/40 bg-amber-950/50 text-amber-200"
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold">
                    {ev.passed ? (
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                    )}
                    Verifier Round {ev.round}: {ev.passed ? "PASSED" : `REJECTED (${ev.issues.length} issues)`}
                  </div>
                  {ev.issues.length > 0 && (
                    <ul className="mt-1 list-disc pl-5 text-[11px]">
                      {ev.issues.map((iss, j) => (
                        <li key={j}>
                          [{iss.code}] {iss.message}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            }
            if (ev.type === "error") {
              return (
                <div key={idx} className="rounded-lg bg-red-950/80 px-2.5 py-2 text-red-200">
                  Error: {ev.message}
                </div>
              );
            }
            if (ev.type === "done") {
              return (
                <div key={idx} className="pt-1 text-[11px] text-zinc-400">
                  Stream finished · status: <strong className="text-white">{ev.status}</strong>
                </div>
              );
            }
            return null;
          })}
        </div>
      )}

      {/* Interactive Follow-Up Questions when awaiting_user */}
      {awaitingQuestions.length > 0 && (
        <form
          onSubmit={handleResume}
          className="mt-4 space-y-3 rounded-xl border border-amber-400/50 bg-amber-950/40 p-3"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
            <HelpCircle className="h-4 w-4" />
            Agent needs confirmation to finalize deterministic math:
          </div>
          {awaitingQuestions.map((q) => {
            const val = draftAnswers[q.id] ?? q.suggested ?? "";
            return (
              <div key={q.id} className="space-y-1 text-xs">
                <label className="block font-semibold text-white">
                  {lang === "ur" && q.prompt.ur ? q.prompt.ur : q.prompt.en}
                </label>
                {q.kind === "choice" && q.options ? (
                  <select
                    value={String(val || q.options[0]?.value || "")}
                    onChange={(e) => setAnswer(q.id, e.target.value)}
                    className="w-full rounded-lg border border-white/20 bg-[#0F1E1A] px-2.5 py-2 text-xs text-white"
                  >
                    {q.options.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {lang === "ur" && opt.label.ur ? opt.label.ur : opt.label.en}
                      </option>
                    ))}
                  </select>
                ) : q.kind === "number" ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step="any"
                      value={val === "" ? "" : Number(val)}
                      onChange={(e) => setAnswer(q.id, Number(e.target.value))}
                      className="w-full rounded-lg border border-white/20 bg-[#0F1E1A] px-2.5 py-2 font-mono text-xs text-white"
                    />
                    {q.unit && <span className="text-zinc-400">{q.unit}</span>}
                  </div>
                ) : q.kind === "confirm" ? (
                  <div className="flex gap-2">
                    {[
                      [true, "Yes / Confirm"],
                      [false, "No"],
                    ].map(([b, lbl]) => (
                      <button
                        key={String(b)}
                        type="button"
                        onClick={() => setAnswer(q.id, Boolean(b))}
                        className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
                          Boolean(val) === b
                            ? "bg-amber-500 text-[#0F1E1A]"
                            : "bg-white/10 text-zinc-200"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                ) : (
                  <input
                    type="text"
                    value={String(val)}
                    onChange={(e) => setAnswer(q.id, e.target.value)}
                    className="w-full rounded-lg border border-white/20 bg-[#0F1E1A] px-2.5 py-2 text-xs text-white"
                  />
                )}
              </div>
            );
          })}
          <button
            type="submit"
            disabled={running}
            className="w-full rounded-xl bg-amber-500 py-2 text-xs font-bold text-[#0F1E1A] hover:bg-amber-400 disabled:opacity-50"
          >
            Confirm &amp; Resume Agent
          </button>
        </form>
      )}
    </div>
  );
}
