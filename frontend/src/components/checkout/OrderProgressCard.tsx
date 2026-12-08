import { customerStatusMessage } from "@pizzablitz/shared";

const DONE = new Set(["COMPLETED", "DELIVERED"]);
const CLOSED = new Set(["CANCELLED", "REJECTED"]);

function currentStep(status: string) {
  if (DONE.has(status)) return 3;
  if (status === "READY_FOR_PICKUP" || status === "OUT_FOR_DELIVERY") return 2;
  return 1;
}

/** Live "we got your order" card shown after checkout instead of the order number. */
export function OrderProgressCard({ status, fulfillment }: { status: string; fulfillment: "DELIVERY" | "PICKUP" }) {
  const closed = CLOSED.has(status);
  const step = currentStep(status);
  const finished = step === 3;
  const steps = ["Erhalten", "In Zubereitung", fulfillment === "DELIVERY" ? "Unterwegs" : "Abholbereit"];

  return (
    <section className="overflow-hidden bg-white p-6 shadow-[0_12px_40px_rgba(16,36,28,0.08)]" aria-live="polite">
      <div className="flex items-center gap-4">
        <div className="relative grid h-16 w-16 shrink-0 place-items-center">
          {!closed && !finished ? (
            <span className="absolute inset-0 rounded-full bg-brand/20 motion-safe:animate-ping" aria-hidden />
          ) : null}
          <span
            className={`relative grid h-16 w-16 place-items-center rounded-full text-3xl ${closed ? "bg-ink/10" : "bg-brand/10"}`}
            aria-hidden
          >
            <span className={!closed && !finished ? "motion-safe:animate-bounce" : ""}>{closed ? "✕" : finished ? "✓" : "🍕"}</span>
          </span>
        </div>
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-[0.2em] text-brand">{closed ? "Bestellung beendet" : "Bestellung aufgenommen"}</p>
          <h1 className="mt-1 font-display text-3xl leading-tight sm:text-4xl">{customerStatusMessage(status, fulfillment)}</h1>
        </div>
      </div>

      {!closed ? (
        <>
          <ol className="mt-6 grid grid-cols-3 gap-2" aria-label="Fortschritt">
            {steps.map((label, index) => {
              const reached = finished || index < step;
              const active = !finished && index === step;
              return (
                <li key={label} className="grid gap-2">
                  <span className="relative h-1.5 overflow-hidden rounded-full bg-ink/10">
                    <span
                      className={`absolute inset-y-0 left-0 rounded-full bg-brand ${
                        reached ? "w-full" : active ? "w-1/2 motion-safe:animate-pulse" : "w-0"
                      }`}
                    />
                  </span>
                  <span className={`text-xs ${reached || active ? "font-medium text-ink" : "text-mute"}`}>
                    {label}
                    {active ? <span className="sr-only"> (aktuell)</span> : null}
                  </span>
                </li>
              );
            })}
          </ol>
          {!finished ? (
            <p className="mt-5 flex items-baseline justify-between gap-3 border-t border-ink/10 pt-4 text-sm">
              <span className="text-mute">Geschätzte Zeit</span>
              <span className="font-display text-2xl">30–45 Min.</span>
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
