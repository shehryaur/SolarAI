import { Suspense } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AuditClientLoader } from "@/components/AuditClientLoader";
import { Wordmark } from "@/components/ui/Art";

async function AuditDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AuditClientLoader id={id} />;
}

export default function AuditPage({ params }: PageProps<"/audit/[id]">) {
  return (
    <div className="mx-auto min-h-dvh w-full max-w-[480px] px-4 pb-12 pt-[max(1rem,env(safe-area-inset-top))]">
      <header className="no-print flex items-center justify-between py-3">
        <Link href="/" aria-label="Home">
          <Wordmark />
        </Link>
        <Link href="/" className="btn-round h-10 w-10" aria-label="Back">
          <ArrowLeft className="h-4 w-4" />
        </Link>
      </header>
      <main className="pt-4">
        <Suspense fallback={<div className="card shimmer h-64" />}>
          <AuditDetail params={params} />
        </Suspense>
      </main>
    </div>
  );
}
