import test from "node:test";
import assert from "node:assert/strict";
import { nextDelay } from "./agent-core.mjs";

test("network failures back off and stay capped", () => {
  assert.equal(nextDelay(0), 3000);
  assert.equal(nextDelay(1), 5000);
  assert.equal(nextDelay(20), 15000);
});
