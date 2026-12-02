"use client";

import { useEffect, useState } from "react";
import type { AuditRecord } from "@/contracts";
import { ReportView } from "./ReportView";

export function AuditClientLoader({ id }: { id: string }) {
  const [record, setRecord] = useState<AuditRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/audit/${encodeURIComponent(id)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`Audit not found (HTTP ${r.status})`);
        return (await r.json()) as AuditRecord;
      })
      .then((data) => {
        if (active) setRecord(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load audit");
      });
    return () => {
      active = false;
    };
  }, [id]);

  if (error) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-xs text-red-900">
        {error}
      </div>
    );
  }
  if (!record) {
    return (
      <div className="rounded-2xl border border-[#E5E1D8] bg-white p-8 text-center text-xs text-zinc-500">
        Loading audit {id}...
      </div>
    );
  }
  if (!record.report) {
    return (
      <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 text-xs text-zinc-700">
        Audit <strong>{record.id}</strong> status: <strong>{record.status}</strong> (no final
        report yet).
      </div>
    );
  }

  return <ReportView report={record.report} lang={record.report.language} />;
}
