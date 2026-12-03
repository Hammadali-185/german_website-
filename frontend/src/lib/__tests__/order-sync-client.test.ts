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
});
