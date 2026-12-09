import { ThermalReceiptPrintSheet } from "@/components/admin/ThermalReceiptPrintSheet";
import { printPageForClaim } from "@/server/services/printing/print.service";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function AgentReceiptPage({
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
  if (page.paper === "A4") notFound();
  const widthMm = page.paper === "ROLL_58" ? 58 : 80;
  if (!page.invoice) {
    return (
      <main className="thermal-wrap">
        <style>{`@page { size: ${widthMm}mm auto; margin: 2mm; } body { font-family: monospace; font-size: 11px; }`}</style>
        <p>Pizza Blitz Testdruck (Bon)</p>
        <p>{widthMm} mm · Drucker verbunden.</p>
      </main>
    );
  }
  return <ThermalReceiptPrintSheet invoice={page.invoice} items={page.receiptItems} widthMm={widthMm} />;
}
