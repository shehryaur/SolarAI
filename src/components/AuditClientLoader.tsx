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
        if (!r.ok) throw new Error("Audit not found");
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

  if (error) return <div className="card text-sm text-red-700">{error}</div>;
  if (!record) return <div className="card shimmer h-64" />;
  if (!record.report) return <div className="card text-sm text-muted">This audit isn&apos;t finished yet.</div>;
  return <ReportView report={record.report} lang={record.report.language} />;
}
