export default function CheckoutLoading() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <p className="text-xs uppercase tracking-[0.2em] text-mute">Kasse</p>
      <h1 className="mt-2 font-display text-4xl sm:text-5xl">Kasse</h1>
      <p className="mt-6 text-sm text-mute" role="status">
        Kasse wird geladen…
      </p>
    </div>
  );
}
