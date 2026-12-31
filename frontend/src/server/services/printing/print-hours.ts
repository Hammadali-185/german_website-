export const PRINT_START_EARLY_MINUTES = 30;

export type PrintHourRow = {
  day: string;
  opens: string;
  closes: string;
};

export type PrintHoursSchedule = {
  timezone: string;
  holidayMode: boolean;
  hours: PrintHourRow[];
};

const WEEKDAY_FROM_SHORT: Record<string, string> = {
  Sun: "SUNDAY",
  Mon: "MONDAY",
  Tue: "TUESDAY",
  Wed: "WEDNESDAY",
  Thu: "THURSDAY",
  Fri: "FRIDAY",
  Sat: "SATURDAY",
};

function zoneOrBerlin(timeZone: string) {
  const zone = timeZone.trim() || "Europe/Berlin";
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone }).format(0);
    return zone;
  } catch {
    return "Europe/Berlin";
  }
}

function clockInZone(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zoneOrBerlin(timeZone),
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const hour = value("hour") === "24" ? "00" : value("hour");
  return {
    day: WEEKDAY_FROM_SHORT[value("weekday")] ?? "",
    minutes: Number(hour) * 60 + Number(value("minute")),
  };
}

function minutesOf(value: string) {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

function formatMinutes(total: number) {
  const wrapped = ((total % 1440) + 1440) % 1440;
  const hour = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function rowForDay(schedule: PrintHoursSchedule, day: string) {
  const serviceDay = schedule.holidayMode ? "HOLIDAY" : day;
  return schedule.hours.find((hour) => hour.day === serviceDay) ?? null;
}

function activeOnDay(nowMinutes: number, row: PrintHourRow | null, earlyMinutes: number) {
  if (!row) return false;
  const start = minutesOf(row.opens) - earlyMinutes;
  const end = minutesOf(row.closes);
  if (start >= 0) return nowMinutes >= start && nowMinutes <= end;
  return nowMinutes <= end;
}

/** Print and Neon wake from 30 minutes before opening until closing, using the saved hours. */
export function isPrintServiceActive(date: Date, schedule: PrintHoursSchedule, earlyMinutes = PRINT_START_EARLY_MINUTES) {
  const clock = clockInZone(date, schedule.timezone);
  if (!clock.day) return false;
  if (activeOnDay(clock.minutes, rowForDay(schedule, clock.day), earlyMinutes)) return true;

  const yesterday = new Date(date.getTime() - 24 * 60 * 60 * 1000);
  const previous = clockInZone(yesterday, schedule.timezone);
  const previousRow = rowForDay(schedule, previous.day);
  if (!previousRow) return false;
  const start = minutesOf(previousRow.opens) - earlyMinutes;
  return start < 0 && clock.minutes >= start + 1440;
}

/** Existing print apps read opens/closes. Moving opens 30 minutes earlier starts their fast polling without a new install. */
export function hoursForPrintAgent(schedule: PrintHoursSchedule, earlyMinutes = PRINT_START_EARLY_MINUTES): PrintHoursSchedule {
  return {
    timezone: schedule.timezone,
    holidayMode: schedule.holidayMode,
    hours: schedule.hours.map((hour) => {
      const shifted = minutesOf(hour.opens) - earlyMinutes;
      const opens = shifted < 0 ? "00:00" : formatMinutes(shifted);
      return {
        ...hour,
        opens: opens <= hour.closes ? opens : hour.opens,
      };
    }),
  };
}
