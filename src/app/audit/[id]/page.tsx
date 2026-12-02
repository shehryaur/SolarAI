import { Suspense } from "react";
import Link from "next/link";
import type { AuditRecord } from "@/contracts";
import { ReportView } from "@/components/ReportView";

async function AuditDetailContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Server-side lookup via relative internal URL fallback or client fetch message
  return <AuditClientLoader id={id} />;
}

export default function AuditPage({ params }: PageProps<"/audit/[id]">) {
  return (
    <div className="min-h-screen bg-[#FAF8F4] px-4 py-6">
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex items-center justify-between no-print">
          <Link
            href="/"
            className="rounded-xl border border-[#E5E1D8] bg-white px-3 py-1.5 text-xs font-bold text-[#0F1E1A] hover:bg-zinc-50"
          >
            ← Back to Solar AI
          </Link>
        </div>
        <Suspense
          fallback={
            <div className="rounded-2xl border border-[#E5E1D8] bg-white p-8 text-center text-xs text-zinc-500">
              Loading saved audit report...
            </div>
          }
        >
          <AuditDetailContent params={params} />
        </Suspense>
      </div>
    </div>
  );
}

// Client loader wrapper so /audit/[id] stays compatible with Cache Components and reads live /api/audit/[id]
import { AuditClientLoader } from "@/components/AuditClientLoader";
export type { AuditRecord };
export { ReportView };
