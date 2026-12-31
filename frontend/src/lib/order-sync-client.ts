"use client";

type PollOptions = {
  intervalMs: number;
  hiddenIntervalMs?: number;
  pauseWhenHidden?: boolean;
  enabled?: boolean;
  onTick: (signal: AbortSignal) => Promise<void>;
};

/**
 * Visibility-aware polling with overlap protection (AbortController).
 */
export function startPolling({ intervalMs, hiddenIntervalMs = 15000, pauseWhenHidden = false, enabled = true, onTick }: PollOptions) {
  if (!enabled || typeof window === "undefined") return () => undefined;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let controller: AbortController | null = null;
  let stopped = false;

  const hidden = () => document.visibilityState !== "visible";
  const delay = () => (hidden() ? hiddenIntervalMs : intervalMs);

  const schedule = () => {
    if (stopped) return;
    if (pauseWhenHidden && hidden()) return;
    timer = setTimeout(run, delay());
  };

  const run = async () => {
    if (stopped) return;
    if (pauseWhenHidden && hidden()) return;
    controller?.abort();
    controller = new AbortController();
    try {
      await onTick(controller.signal);
    } catch (error) {
      if ((error as { name?: string })?.name !== "AbortError") {
        console.warn("[order-sync]", error);
      }
    } finally {
      schedule();
    }
  };

  const onVisibility = () => {
    if (document.visibilityState === "visible") {
      if (timer) clearTimeout(timer);
      void run();
      return;
    }
    if (!pauseWhenHidden) return;
    if (timer) clearTimeout(timer);
    timer = null;
    controller?.abort();
  };

  document.addEventListener("visibilitychange", onVisibility);
  void run();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    controller?.abort();
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
