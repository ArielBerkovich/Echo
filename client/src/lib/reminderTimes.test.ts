import { test } from "node:test";
import assert from "node:assert/strict";
import { localDateTime, reminderTime } from "./reminderTimes.js";

test("reminder presets preserve local calendar dates across month boundaries", () => {
  const now = new Date(2026, 0, 31, 23, 50);
  assert.equal(localDateTime(reminderTime("tomorrow", now)), "2026-02-01T09:00");
  assert.equal(localDateTime(reminderTime("week", now)), "2026-02-07T09:00");
  assert.equal(reminderTime("minutes", now).getTime() - now.getTime(), 30 * 60_000);
  assert.equal(now.getDate(), 31);
});
