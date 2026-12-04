import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultMeetingStart, firstAvailableSlot, formatCalendarEventDate } from "./calendarMeetings.js";

test("suggests a slot after overlapping busy periods and accepts adjacent boundaries", () => {
  const iso = (time: string) => `2026-12-02T${time}:00.000Z`;
  const blocks = [
    { start: iso("09:40"), end: iso("10:30") },
    { start: iso("09:00"), end: iso("10:00") },
    { start: iso("11:00"), end: iso("12:00") },
  ];
  const start = new Date(iso("09:15"));
  assert.equal(firstAvailableSlot(blocks, start, new Date(iso("12:00")), 30 * 60_000)?.toISOString(), iso("10:30"));
  assert.equal(firstAvailableSlot(blocks, start, new Date(iso("12:00")), 45 * 60_000), null);
});

test("defaults to the next half hour today and 9 a.m. on another date", () => {
  const now = new Date(2026, 11, 2, 23, 47);
  assert.deepEqual(defaultMeetingStart(new Date(2026, 11, 2), now), new Date(2026, 11, 3));
  assert.deepEqual(defaultMeetingStart(new Date(2026, 11, 6), now), new Date(2026, 11, 6, 9));
});

test("formats event dates as zero-padded day, month, and year in local time", () => {
  assert.equal(formatCalendarEventDate(new Date(2026, 0, 7, 19, 30)), "07/01/2026");
});
