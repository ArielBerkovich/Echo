import { parseCalendarDay } from "./annualCelebration.js";

const dayMs = 86_400_000;
export type RepeatFrequency = "daily" | "weekdays" | "weekly" | "monthly";

export function calendarZone(zone: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    });
  } catch {
    return null;
  }
}

export function wallTime(date: Date, zone: Intl.DateTimeFormat) {
  const parts = Object.fromEntries(zone.formatToParts(date).map(({ type, value }) => [type, value]));
  return Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`) + date.getUTCMilliseconds();
}

export function instantForWallTime(time: number, zone: Intl.DateTimeFormat) {
  const offsets = [time - dayMs, time + dayMs].map(value => wallTime(new Date(value), zone) - value);
  const candidates = [...new Set(offsets)].map(offset => time - offset).sort((a, b) => a - b);
  // Prefer the earlier instant in a repeated hour. Move forward across a gap.
  return new Date(candidates.find(candidate => wallTime(new Date(candidate), zone) === time) ?? candidates.at(-1));
}

export function shiftCalendarDay(day: string, count: number) {
  return new Date(parseCalendarDay(day).getTime() + count * dayMs).toISOString().slice(0, 10);
}

export function calendarDayDifference(first: string, second: string) {
  return (parseCalendarDay(first).getTime() - parseCalendarDay(second).getTime()) / dayMs;
}

export function repeatDates(start: Date, end: Date, zone: Intl.DateTimeFormat, frequency: RepeatFrequency, count: number, endOn?: string, nonWorkingDays: readonly number[] = [5, 6]) {
  const firstWall = new Date(wallTime(start, zone));
  const span = wallTime(end, zone) - firstWall.getTime();
  if (endOn && firstWall.toISOString().slice(0, 10) > endOn) return [];
  if (frequency === "weekdays" && nonWorkingDays.includes(firstWall.getUTCDay())) return [];
  const dates = [{ startsAt: start, endsAt: end, dayOffset: 0 }];
  for (let step = 1; dates.length < count; step++) {
    const next = new Date(firstWall);
    if (frequency !== "monthly") next.setUTCDate(next.getUTCDate() + (frequency === "weekly" ? 7 : 1) * step);
    else {
      next.setUTCMonth(next.getUTCMonth() + step);
      if (next.getUTCDate() !== firstWall.getUTCDate()) continue;
    }
    if (endOn && next.toISOString().slice(0, 10) > endOn) break;
    if (frequency === "weekdays" && nonWorkingDays.includes(next.getUTCDay())) continue;
    const startsAt = instantForWallTime(next.getTime(), zone);
    const endsAt = instantForWallTime(next.getTime() + span, zone);
    dates.push({
      startsAt,
      endsAt: endsAt > startsAt ? endsAt : new Date(startsAt.getTime() + end.getTime() - start.getTime()),
      dayOffset: Math.round((next.getTime() - firstWall.getTime()) / dayMs),
    });
  }
  return dates;
}
