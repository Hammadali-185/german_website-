import { InvoicePrintSheet } from "@/components/admin/InvoicePrintSheet";
import { printPageForClaim } from "@/server/services/printing/print.service";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function AgentInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ jobId: string }>;
  searchParams: Promise<{ claim?: string }>;
}) {
  const { jobId } = await params;
  const { claim } = await searchParams;
  const page = claim ? await printPageForClaim(jobId, claim) : null;
  if (!page) notFound();
  if (page.paper !== "A4") notFound();
  if (!page.invoice) {
    return (
      <main className="min-h-screen bg-white p-6 text-forest">
        <p>Pizza Blitz Testdruck</p>
      </main>
    );
  }
  return <InvoicePrintSheet invoice={page.invoice} />;
}
