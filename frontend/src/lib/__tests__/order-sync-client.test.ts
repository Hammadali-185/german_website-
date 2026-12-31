import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("startPolling", () => {
  const listeners = new Map<string, Set<() => void>>();

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    listeners.clear();
    (globalThis as { window: unknown }).window = globalThis;
    (globalThis as { document: Document }).document = {
      get visibilityState() {
        return "visible";
      },
      addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
        const set = listeners.get(type) ?? new Set();
        set.add(listener as () => void);
        listeners.set(type, set);
      },
      removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
        listeners.get(type)?.delete(listener as () => void);
      },
    } as Document;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("fires on the configured 2500ms interval", async () => {
    const { startPolling } = await import("@/lib/order-sync-client");
    let ticks = 0;
    const stop = startPolling({
      intervalMs: 2500,
      onTick: async () => {
        ticks += 1;
      },
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(ticks).toBe(1);
    await vi.advanceTimersByTimeAsync(2500);
    expect(ticks).toBe(2);
    stop();
  });

  it("uses 20 seconds while the tab is hidden and aborts the request when polling stops", async () => {
    const { startPolling } = await import("@/lib/order-sync-client");
    let hidden = true;
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
    let ticks = 0;
    const stop = startPolling({
      intervalMs: 2500,
      hiddenIntervalMs: 20000,
      onTick: async () => {
        ticks += 1;
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(ticks).toBe(1);
    await vi.advanceTimersByTimeAsync(2500);
    expect(ticks).toBe(1);
    await vi.advanceTimersByTimeAsync(20000);
    expect(ticks).toBe(2);
    stop();

    hidden = false;
    const signals: AbortSignal[] = [];
    const restart = startPolling({
      intervalMs: 2500,
      onTick: (signal) => {
        signals.push(signal);
        return new Promise((resolve) => {
          signal.addEventListener("abort", () => resolve());
        });
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(signals).toHaveLength(1);
    restart();
    expect(signals[0]?.aborted).toBe(true);

    let again = 0;
    const third = startPolling({
      intervalMs: 2500,
      onTick: async () => {
        again += 1;
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(again).toBe(1);
    third();
  });

  it("stops admin polling while the tab is hidden and resumes when it is visible", async () => {
    const { startPolling } = await import("@/lib/order-sync-client");
    let hidden = false;
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
    let ticks = 0;
    const stop = startPolling({
      intervalMs: 2500,
      pauseWhenHidden: true,
      onTick: async () => {
        ticks += 1;
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(ticks).toBe(1);
    hidden = true;
    listeners.get("visibilitychange")?.forEach((listener) => listener());
    await vi.advanceTimersByTimeAsync(20000);
    expect(ticks).toBe(1);
    hidden = false;
    listeners.get("visibilitychange")?.forEach((listener) => listener());
    await vi.advanceTimersByTimeAsync(0);
    expect(ticks).toBe(2);
    stop();
  });
});
