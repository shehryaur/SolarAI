"use client";

import { Check, Loader2, ShieldAlert, ShieldCheck, Wrench, X } from "lucide-react";
import type { AgentEvent } from "@/contracts";

/** Compact, readable agent log (tool calls, results, verifier rounds). */
export function AgentTracePanel({ events, running }: { events: AgentEvent[]; running: boolean }) {
  return (
    <div className="card max-h-80 space-y-1.5 overflow-y-auto p-3 font-mono text-[11px] leading-relaxed">
      {events.map((ev, i) => {
        switch (ev.type) {
          case "started":
            return (
              <Row key={i} icon={<Check className="h-3 w-3" />} tone="muted">
                started · {ev.provider}
              </Row>
            );
          case "thinking":
            return (
              <Row key={i} tone="muted">
                {ev.text}
              </Row>
            );
          case "tool_call":
            return (
              <Row key={i} icon={<Wrench className="h-3 w-3" />}>
                {ev.tool}
              </Row>
            );
          case "tool_result":
            return (
              <Row key={i} icon={ev.ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />} tone={ev.ok ? "ok" : "bad"}>
                {ev.summary} <span className="text-muted">· {ev.durationMs}ms</span>
              </Row>
            );
          case "verifier":
            return (
              <Row key={i} icon={ev.passed ? <ShieldCheck className="h-3 w-3" /> : <ShieldAlert className="h-3 w-3" />} tone={ev.passed ? "ok" : "warn"}>
                verifier #{ev.round} {ev.passed ? "passed" : `${ev.issues.length} issue(s)`}
              </Row>
            );
          case "error":
            return (
              <Row key={i} icon={<X className="h-3 w-3" />} tone="bad">
                {ev.message}
              </Row>
            );
          case "done":
            return (
              <Row key={i} tone="muted">
                done · {ev.status}
              </Row>
            );
          default:
            return null;
        }
      })}
      {running && (
        <Row icon={<Loader2 className="h-3 w-3 animate-spin" />} tone="muted">
          …
        </Row>
      )}
    </div>
  );
}

function Row({ icon, tone = "ink", children }: { icon?: React.ReactNode; tone?: "ink" | "muted" | "ok" | "bad" | "warn"; children: React.ReactNode }) {
  const color = { ink: "text-ink", muted: "text-muted", ok: "text-green-deep", bad: "text-red-600", warn: "text-amber-600" }[tone];
  return (
    <div className={`flex items-start gap-2 rounded-xl px-2 py-1 ${color}`}>
      <span className="mt-0.5 w-3 shrink-0">{icon}</span>
      <span className="break-words">{children}</span>
    </div>
  );
}
