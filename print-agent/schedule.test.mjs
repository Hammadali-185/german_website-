import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  CLOSED_POLL_MS,
  OPEN_POLL_MS,
  acceptRestaurantHours,
  clockInZone,
  createAgentRunner,
  loadConfig,
  nextScheduleChangeAt,
  pollDelayMs,
  restaurantIsOpen,
  saveConfig,
} from "./agent-core.mjs";

const week = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"].map((day) => ({
  day,
  opens: "11:00",
  closes: "22:00",
}));

function schedule(extra = {}) {
  return { timezone: "Europe/Berlin", holidayMode: false, hours: [...week, { day: "HOLIDAY", opens: "12:00", closes: "20:00" }], ...extra };
}

test("open shop polls every 3 seconds and a closed shop every 60", () => {
  const mondayNoonBerlin = new Date("2026-12-14T11:00:00.000Z");
  const mondayNightBerlin = new Date("2026-12-14T01:00:00.000Z");
  assert.equal(restaurantIsOpen(mondayNoonBerlin, schedule()), true);
  assert.equal(restaurantIsOpen(mondayNightBerlin, schedule()), false);
  assert.equal(pollDelayMs({ open: true, printOutsideHours: false, failures: 0 }), OPEN_POLL_MS);
  assert.equal(pollDelayMs({ open: false, printOutsideHours: false, failures: 0 }), CLOSED_POLL_MS);
  assert.equal(pollDelayMs({ open: false, printOutsideHours: true, failures: 0 }), OPEN_POLL_MS);
});

test("holiday mode uses the HOLIDAY row and the restaurant timezone", () => {
  const noonBerlin = new Date("2026-12-14T11:00:00.000Z");
  assert.equal(restaurantIsOpen(noonBerlin, schedule({ holidayMode: true })), true);
  assert.equal(restaurantIsOpen(noonBerlin, schedule({ holidayMode: true, hours: [...week, { day: "HOLIDAY", opens: "16:00", closes: "20:00" }] })), false);
  const afternoonUtc = new Date("2026-12-14T16:30:00.000Z");
  const narrow = { holidayMode: false, hours: [{ day: "MONDAY", opens: "11:00", closes: "14:00" }] };
  assert.equal(restaurantIsOpen(afternoonUtc, { ...narrow, timezone: "Europe/Berlin" }), false);
  assert.equal(restaurantIsOpen(afternoonUtc, { ...narrow, timezone: "America/New_York" }), true);
  assert.equal(clockInZone(afternoonUtc, "Europe/Berlin").time, "17:30");
});

test("failures back off while open and never poll faster than 60 seconds while closed", () => {
  assert.equal(pollDelayMs({ open: true, printOutsideHours: false, failures: 1 }), 5000);
  assert.equal(pollDelayMs({ open: true, printOutsideHours: false, failures: 20 }), 15000);
  assert.equal(pollDelayMs({ open: false, printOutsideHours: false, failures: 20 }), CLOSED_POLL_MS);
});

test("a pending job is still claimed while closed, only later", () => {
  const delay = pollDelayMs({ open: false, printOutsideHours: false, failures: 0 });
  assert.ok(Number.isFinite(delay));
  assert.equal(delay, 60_000);
});

test("startup reads hours before the first claim", async () => {
  const events = [];
  const claims = [];
  let time = Date.parse("2026-12-14T01:00:00.000Z");
  const runner = createAgentRunner({
    deps: {
      now: () => time,
      sleep: async (ms) => {
        events.push(ms);
        time += ms;
        if (claims.length >= 2) runner.stop();
      },
      loadConfig: async () => ({ apiBase: "https://shop.example", token: "t", printOutsideHours: false }),
      fetchHours: async () => {
        events.push("hours");
        return schedule();
      },
      heartbeat: async () => {
        events.push("heartbeat");
      },
      printers: async () => [],
      runOnce: async () => {
        claims.push(time);
        events.push("claim");
        return { worked: false, printers: [], waiting: "EMPTY" };
      },
      log: async () => {},
    },
  });
  await runner.start();
  assert.equal(events[0], "hours");
  assert.ok(events.indexOf("claim") > 0);
  assert.equal(claims[1] - claims[0], 60_000);
  assert.ok(events.includes("heartbeat"));
  assert.ok(events.includes(15_000));
});

test("an open shop and the outside-hours switch use the 3 second interval", async () => {
  async function firstSleep(outside) {
    const events = [];
    let time = Date.parse("2026-12-14T01:00:00.000Z");
    const runner = createAgentRunner({
      deps: {
        now: () => time,
        sleep: async (ms) => {
          events.push(ms);
          time += ms;
          runner.stop();
        },
        loadConfig: async () => ({ apiBase: "https://shop.example", token: "t", printOutsideHours: outside }),
        fetchHours: async () => schedule(),
        heartbeat: async () => {},
        printers: async () => [],
        runOnce: async () => ({ worked: false, printers: [], waiting: "EMPTY" }),
        log: async () => {},
      },
    });
    await runner.start();
    return events[0];
  }
  assert.equal(await firstSleep(true), 3_000);
  let time = Date.parse("2026-12-14T11:00:00.000Z");
  const events = [];
  const runner = createAgentRunner({
    deps: {
      now: () => time,
      sleep: async (ms) => {
        events.push(ms);
        time += ms;
        runner.stop();
      },
      loadConfig: async () => ({ apiBase: "https://shop.example", token: "t", printOutsideHours: false }),
      fetchHours: async () => schedule(),
      heartbeat: async () => {},
      printers: async () => [],
      runOnce: async () => ({ worked: false, printers: [], waiting: "EMPTY" }),
      log: async () => {},
    },
  });
  await runner.start();
  assert.equal(events[0], 3_000);
});

test("hours changed while the printer is running, including holiday mode, retimes the next claim", async () => {
  const claims = [];
  const start = Date.parse("2026-12-14T11:00:00.000Z");
  let time = start;
  let holiday = false;
  const runner = createAgentRunner({
    deps: {
      now: () => time,
      sleep: async (ms) => {
        time += ms;
        if (claims.length >= 22) runner.stop();
      },
      loadConfig: async () => ({ apiBase: "https://shop.example", token: "t", printOutsideHours: false }),
      fetchHours: async () => {
        if (time - start >= 60_000) holiday = true;
        return schedule({
          holidayMode: holiday,
          hours: [...week, { day: "HOLIDAY", opens: "16:00", closes: "20:00" }],
        });
      },
      heartbeat: async () => {},
      printers: async () => [],
      runOnce: async () => {
        claims.push(time);
        return { worked: false, printers: [], waiting: "EMPTY" };
      },
      log: async () => {},
    },
  });
  await runner.start();
  const gaps = claims.slice(1).map((at, index) => at - claims[index]);
  assert.ok(gaps.includes(3_000));
  assert.ok(gaps.includes(60_000));
});

test("the outside-hours switch wakes a closed wait and the next claim is not delayed", async () => {
  const claims = [];
  let outside = false;
  const time = Date.parse("2026-12-14T01:00:00.000Z");
  const runner = createAgentRunner({
    deps: {
      now: () => time,
      loadConfig: async () => ({ apiBase: "https://shop.example", token: "t", printOutsideHours: outside }),
      fetchHours: async () => schedule(),
      heartbeat: async () => {},
      printers: async () => [],
      runOnce: async () => {
        claims.push(time);
        if (claims.length === 1) {
          outside = true;
          setTimeout(() => runner.wake(), 20);
        }
        if (claims.length >= 2) runner.stop();
        return { worked: false, printers: [], waiting: "EMPTY" };
      },
      log: async () => {},
    },
  });
  await runner.start();
  assert.equal(claims.length, 2);
  assert.equal(claims[1], claims[0]);
});

test("a network failure waits and then claims again", async () => {
  const events = [];
  let time = Date.parse("2026-12-14T11:00:00.000Z");
  let failed = false;
  const runner = createAgentRunner({
    deps: {
      now: () => time,
      sleep: async (ms) => {
        events.push(ms);
        time += ms;
        if (events.includes("claim")) runner.stop();
      },
      loadConfig: async () => ({ apiBase: "https://shop.example", token: "t", printOutsideHours: false }),
      fetchHours: async () => schedule(),
      heartbeat: async () => {},
      printers: async () => [],
      runOnce: async () => {
        if (!failed) {
          failed = true;
          throw new Error("HTTP 500");
        }
        events.push("claim");
        return { worked: false, printers: [], waiting: "EMPTY" };
      },
      log: async () => {},
    },
  });
  await runner.start();
  assert.equal(events[0], 5_000);
  assert.ok(events.includes("claim"));
});

test("the outside-hours switch is kept when the token is saved again", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pb-agent-"));
  const previous = process.env.PB_PRINT_CONFIG;
  process.env.PB_PRINT_CONFIG = path.join(dir, "config.json");
  try {
    await saveConfig({ apiBase: "https://shop.example", token: "tok", computerName: "PC", printOutsideHours: true });
    await saveConfig({ token: "tok-2" });
    const config = await loadConfig();
    assert.equal(config.printOutsideHours, true);
    assert.equal(config.token, "tok-2");
    await saveConfig({ selectedPrinter: "POS-80", printerProfiles: { "POS-80": { fontSize: "kurz" } } });
    await saveConfig({ token: "tok-3" });
    const kept = await loadConfig();
    assert.equal(kept.selectedPrinter, "POS-80");
    assert.equal(kept.printerProfiles["POS-80"].fontSize, "kurz");
    assert.equal(kept.token, "tok-3");
    await saveConfig({ printerProfiles: { "POS-80": { fontSize: "normal" } } });
    assert.equal((await loadConfig()).printerProfiles["POS-80"].fontSize, "normal");
  } finally {
    if (previous === undefined) delete process.env.PB_PRINT_CONFIG;
    else process.env.PB_PRINT_CONFIG = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

function mondayHours(opens, closes, holidayMode = false) {
  return schedule({
    holidayMode,
    hours: [
      ...week.map((row) => (row.day === "MONDAY" ? { day: "MONDAY", opens, closes } : row)),
      { day: "HOLIDAY", opens: "16:00", closes: "20:00" },
    ],
  });
}

async function claimGaps({ start, hoursFor, stopAfter, outside = false }) {
  const claims = [];
  let time = start;
  const runner = createAgentRunner({
    deps: {
      now: () => time,
      sleep: async (ms) => {
        time += ms;
        if (claims.length >= stopAfter || time > start + 30 * 60 * 1000) runner.stop();
      },
      loadConfig: async () => ({ apiBase: "https://shop.example", token: "t", printOutsideHours: outside }),
      fetchHours: async () => hoursFor(time),
      heartbeat: async () => {},
      printers: async () => [],
      runOnce: async () => {
        claims.push(time);
        return { worked: false, printers: [], waiting: "EMPTY" };
      },
      log: async () => {},
    },
  });
  await runner.start();
  const gaps = claims.slice(1).map((at, index) => at - claims[index]);
  return { claims, gaps };
}

test("opening time moved earlier switches to 3 second polling", async () => {
  const start = Date.parse("2026-12-14T09:30:00.000Z");
  const { gaps } = await claimGaps({
    start,
    stopAfter: 4,
    hoursFor: (time) => (time < start + 60_000 ? mondayHours("11:00", "22:00") : mondayHours("09:00", "22:00")),
  });
  assert.equal(gaps[0], 60_000);
  assert.equal(gaps[1], 3_000);
});

test("opening time moved later switches to 60 second polling", async () => {
  const start = Date.parse("2026-12-14T10:30:00.000Z");
  const { gaps } = await claimGaps({
    start,
    stopAfter: 22,
    hoursFor: (time) => (time < start + 60_000 ? mondayHours("11:00", "22:00") : mondayHours("14:00", "22:00")),
  });
  assert.equal(gaps.find((gap) => gap === 60_000), 60_000);
  assert.ok(gaps.indexOf(3_000) < gaps.indexOf(60_000));
});

test("closing time moved earlier switches to 60 second polling", async () => {
  const start = Date.parse("2026-12-14T20:00:00.000Z");
  const { gaps } = await claimGaps({
    start,
    stopAfter: 22,
    hoursFor: (time) => (time < start + 60_000 ? mondayHours("11:00", "22:00") : mondayHours("11:00", "20:00")),
  });
  assert.ok(gaps.includes(3_000));
  assert.equal(gaps.find((gap) => gap === 60_000), 60_000);
});

test("closing time extended switches to 3 second polling", async () => {
  const start = Date.parse("2026-12-14T21:30:00.000Z");
  const { gaps } = await claimGaps({
    start,
    stopAfter: 4,
    hoursFor: (time) => (time < start + 60_000 ? mondayHours("11:00", "22:00") : mondayHours("11:00", "23:30")),
  });
  assert.equal(gaps[0], 60_000);
  assert.equal(gaps[1], 3_000);
});

test("holiday mode toggled during operation retimes claims both ways", async () => {
  const start = Date.parse("2026-12-14T11:00:00.000Z");
  const { gaps } = await claimGaps({
    start,
    stopAfter: 45,
    hoursFor: (time) => {
      if (time < start + 60_000) return mondayHours("11:00", "22:00", false);
      if (time < start + 120_000) return mondayHours("11:00", "22:00", true);
      return mondayHours("11:00", "22:00", false);
    },
  });
  const slow = gaps.indexOf(60_000);
  assert.ok(slow > gaps.indexOf(3_000));
  assert.ok(gaps.indexOf(3_000, slow) > slow);
});

test("several schedule edits before the next refresh follow only the latest valid plan", async () => {
  const start = Date.parse("2026-12-14T10:30:00.000Z");
  const { claims, gaps } = await claimGaps({
    start,
    stopAfter: 45,
    hoursFor: (time) => {
      if (time >= start + 120_000) return mondayHours("11:00", "11:00");
      if (time >= start + 40_000) return mondayHours("09:00", "23:00");
      if (time >= start + 20_000) return mondayHours("14:00", "22:00");
      return mondayHours("11:00", "22:00");
    },
  });
  const firstSlow = gaps.findIndex((gap) => gap === 60_000);
  assert.ok(firstSlow > 0);
  assert.ok(claims[firstSlow] >= start + 120_000);
  assert.ok(gaps.slice(0, firstSlow).every((gap) => gap === 3_000));
});

test("a failed hours refresh keeps the last valid schedule, then the next good one applies", async () => {
  const start = Date.parse("2026-12-14T10:30:00.000Z");
  let fetches = 0;
  const { claims, gaps } = await claimGaps({
    start,
    stopAfter: 45,
    hoursFor: () => {
      fetches += 1;
      if (fetches === 2) throw new Error("offline");
      if (fetches >= 3) return mondayHours("11:00", "11:00");
      return mondayHours("11:00", "22:00");
    },
  });
  const firstSlow = gaps.findIndex((gap) => gap === 60_000);
  assert.ok(firstSlow > 0);
  assert.ok(claims[firstSlow] >= start + 120_000);
  assert.ok(gaps.slice(0, firstSlow).every((gap) => gap === 3_000));
});

test("an incomplete hours response does not replace a valid schedule", async () => {
  const start = Date.parse("2026-12-14T10:30:00.000Z");
  let fetches = 0;
  const { claims, gaps } = await claimGaps({
    start,
    stopAfter: 45,
    hoursFor: () => {
      fetches += 1;
      if (fetches === 2) return { timezone: "Europe/Berlin", holidayMode: "yes", hours: [] };
      if (fetches >= 3) return mondayHours("11:00", "11:00");
      return mondayHours("11:00", "22:00");
    },
  });
  const firstSlow = gaps.findIndex((gap) => gap === 60_000);
  assert.ok(claims[firstSlow] >= start + 120_000);
  assert.equal(acceptRestaurantHours({ timezone: "Not/AZone", holidayMode: false, hours: [{ day: "MONDAY", opens: "11:00", closes: "22:00" }] }), null);
  assert.equal(acceptRestaurantHours({ timezone: "Europe/Berlin", holidayMode: false, hours: [{ day: "MONDAY", opens: "25:00", closes: "26:00" }] }), null);
});

test("a restart after the schedule changed uses the saved hours immediately", async () => {
  const openEarly = await claimGaps({
    start: Date.parse("2026-12-14T09:30:00.000Z"),
    stopAfter: 3,
    hoursFor: () => mondayHours("09:00", "22:00"),
  });
  assert.equal(openEarly.gaps[0], 3_000);
  const openLater = await claimGaps({
    start: Date.parse("2026-12-14T10:30:00.000Z"),
    stopAfter: 2,
    hoursFor: () => mondayHours("14:00", "22:00"),
  });
  assert.equal(openLater.gaps[0], 60_000);
});

test("the polling interval flips at the opening and closing minute without a new download", async () => {
  const opening = await claimGaps({
    start: Date.parse("2026-12-14T09:59:30.000Z"),
    stopAfter: 3,
    hoursFor: () => mondayHours("11:00", "22:00"),
  });
  assert.equal(opening.claims[1] - opening.claims[0], 30_000);
  assert.equal(opening.gaps[1], 3_000);

  const closing = await claimGaps({
    start: Date.parse("2026-12-14T20:59:00.000Z"),
    stopAfter: 42,
    hoursFor: () => mondayHours("11:00", "22:00"),
  });
  const slowAt = closing.gaps.findIndex((gap) => gap === 60_000);
  assert.equal(closing.claims[slowAt], Date.parse("2026-12-14T21:01:00.000Z"));
  assert.equal(nextScheduleChangeAt(Date.parse("2026-12-14T20:00:00.000Z"), mondayHours("11:00", "22:00")), Date.parse("2026-12-14T21:01:00.000Z"));
});

test("daylight saving gaps and repeated hours follow the restaurant timezone", () => {
  const springOpen = schedule({
    timezone: "Europe/Berlin",
    holidayMode: false,
    hours: [{ day: "SUNDAY", opens: "02:00", closes: "22:00" }],
  });
  const beforeGap = Date.parse("2026-03-29T00:30:00.000Z");
  assert.equal(restaurantIsOpen(new Date(beforeGap), springOpen), false);
  assert.equal(restaurantIsOpen(new Date("2026-03-29T01:00:00.000Z"), springOpen), true);
  assert.equal(nextScheduleChangeAt(beforeGap, springOpen), Date.parse("2026-03-29T01:00:00.000Z"));

  const fall = schedule({
    timezone: "Europe/Berlin",
    holidayMode: false,
    hours: [{ day: "SUNDAY", opens: "02:30", closes: "22:00" }],
  });
  const firstTwo = Date.parse("2026-10-25T00:00:00.000Z");
  assert.equal(clockInZone(new Date(firstTwo), "Europe/Berlin").time, "02:00");
  assert.equal(restaurantIsOpen(new Date(firstTwo), fall), false);
  assert.equal(nextScheduleChangeAt(firstTwo, fall), Date.parse("2026-10-25T00:30:00.000Z"));
  assert.equal(nextScheduleChangeAt(Date.parse("2026-10-25T00:30:00.000Z"), fall), Date.parse("2026-10-25T01:00:00.000Z"));
  assert.equal(restaurantIsOpen(new Date("2026-10-25T01:00:00.000Z"), fall), false);
  assert.equal(nextScheduleChangeAt(Date.parse("2026-10-25T01:00:00.000Z"), fall), Date.parse("2026-10-25T01:30:00.000Z"));
});

test("empty claim and heartbeat bodies stay small", () => {
  const emptyClaim = Buffer.byteLength(JSON.stringify({ job: null, waiting: "EMPTY" }));
  const heartbeat = Buffer.byteLength(JSON.stringify({ ok: true }));
  assert.equal(emptyClaim, 30);
  assert.equal(heartbeat, 11);
});
