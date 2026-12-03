import { describe, expect, it } from "vitest";
import { cartPersistHasHydrated, onCartPersistHydration } from "../cart-persist";

describe("cart persist SSR safety", () => {
  it("reports not hydrated outside the browser", () => {
    expect(cartPersistHasHydrated()).toBe(false);
  });

  it("onCartPersistHydration is a no-op unsubscribe on the server", () => {
    let called = false;
    const stop = onCartPersistHydration(() => {
      called = true;
    });
    expect(called).toBe(false);
    expect(() => stop()).not.toThrow();
  });
});
