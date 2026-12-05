import { formatEuro } from "@/lib/format";

export function PriceTag({
  cents,
  originalCents,
  percent,
  prefix = "",
  className = "",
}: {
  cents: number;
  originalCents?: number;
  percent?: number;
  prefix?: string;
  className?: string;
}) {
  const onSale = Boolean(percent && percent > 0 && originalCents != null && originalCents > cents);
  return (
    <span className={`inline-flex flex-wrap items-center gap-2 ${className}`}>
      {onSale ? <del className="text-mute">{formatEuro(originalCents ?? 0)}</del> : null}
      <span className="font-medium">
        {prefix}
        {formatEuro(cents)}
      </span>
      {onSale ? <span className="rounded-full bg-brand px-2 py-0.5 text-[11px] font-semibold text-white">{percent}% OFF</span> : null}
    </span>
  );
}
