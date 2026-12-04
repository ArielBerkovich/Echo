import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarZone, repeatDates } from "./calendarRecurrence.js";

test("weekly events keep their local time across daylight saving changes", () => {
  const dates = repeatDates(new Date("2026-03-06T14:00:00Z"), new Date("2026-03-06T15:00:00Z"),
    calendarZone("America/New_York")!, "weekly", 3);
  assert.deepEqual(dates.map(entry => entry.startsAt.toISOString()), [
    "2026-03-06T14:00:00.000Z", "2026-03-13T13:00:00.000Z", "2026-03-20T13:00:00.000Z",
  ]);
  assert.equal(dates[1].endsAt.toISOString(), "2026-03-13T14:00:00.000Z");
});

test("monthly events skip months without the selected day", () => {
  const dates = repeatDates(new Date("2026-01-31T09:00:00Z"), new Date("2026-01-31T10:00:00Z"),
    calendarZone("UTC")!, "monthly", 3);
  assert.deepEqual(dates.map(entry => entry.startsAt.toISOString().slice(0, 10)), ["2026-01-31", "2026-03-31", "2026-05-31"]);
});

test("daily events keep their local time and advance one calendar date through daylight saving changes", () => {
  const dates = repeatDates(new Date("2026-03-07T14:00:00Z"), new Date("2026-03-07T15:00:00Z"),
    calendarZone("America/New_York")!, "daily", 3);
  assert.deepEqual(dates.map(entry => [entry.startsAt.toISOString(), entry.endsAt.toISOString(), entry.dayOffset]), [
    ["2026-03-07T14:00:00.000Z", "2026-03-07T15:00:00.000Z", 0],
    ["2026-03-08T13:00:00.000Z", "2026-03-08T14:00:00.000Z", 1],
    ["2026-03-09T13:00:00.000Z", "2026-03-09T14:00:00.000Z", 2],
  ]);
});

test("weekday repeats skip weekends and finish on the inclusive end date", () => {
  const dates = repeatDates(new Date("2027-01-01T09:00:00Z"), new Date("2027-01-01T10:00:00Z"),
    calendarZone("UTC")!, "weekdays", 53, "2027-01-05", [0, 6]);
  assert.deepEqual(dates.map(entry => entry.startsAt.toISOString().slice(0, 10)), ["2027-01-01", "2027-01-04", "2027-01-05"]);
});
