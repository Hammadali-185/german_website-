import { describe, expect, it } from "vitest";
import { hoursForPrintAgent, isPrintServiceActive } from "../print-hours";

const week = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"].map((day) => ({
  day,
  opens: "11:00",
  closes: "22:00",
}));

const schedule = {
  timezone: "Europe/Berlin",
  holidayMode: false,
  hours: [...week, { day: "HOLIDAY", opens: "12:00", closes: "20:00" }],
};

describe("print service hours", () => {
  it("starts 30 minutes before opening and follows a changed opening time", () => {
    expect(isPrintServiceActive(new Date("2026-12-14T09:29:00.000Z"), schedule)).toBe(false);
    expect(isPrintServiceActive(new Date("2026-12-14T09:30:00.000Z"), schedule)).toBe(true);
    expect(isPrintServiceActive(new Date("2026-12-14T21:00:00.000Z"), schedule)).toBe(true);
    expect(isPrintServiceActive(new Date("2026-12-14T21:01:00.000Z"), schedule)).toBe(false);

    const later = { ...schedule, hours: week.map((hour) => ({ ...hour, opens: "12:00" })) };
    expect(isPrintServiceActive(new Date("2026-12-14T09:30:00.000Z"), later)).toBe(false);
    expect(isPrintServiceActive(new Date("2026-12-14T10:30:00.000Z"), later)).toBe(true);
  });

  it("uses the holiday row and tells the installed print app to open 30 minutes early", () => {
    const holiday = { ...schedule, holidayMode: true };
    expect(isPrintServiceActive(new Date("2026-12-14T10:29:00.000Z"), holiday)).toBe(false);
    expect(isPrintServiceActive(new Date("2026-12-14T10:30:00.000Z"), holiday)).toBe(true);
    expect(hoursForPrintAgent(schedule).hours.find((hour) => hour.day === "MONDAY")).toMatchObject({
      opens: "10:30",
      closes: "22:00",
    });
  });
});
