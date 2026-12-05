import { test } from "node:test";
import assert from "node:assert/strict";
import { futureReminderTime } from "./reminders.js";
import { Reminder } from "../models/Reminder.js";

test("reminders reject missing, malformed, and past times", () => {
  const now = Date.parse("2026-11-19T09:00:00Z");
  for (const value of [null, undefined, {}, [], 0, "", "invalid", "2026-11-19T08:00:00Z", "2026-11-19T09:00:00Z"]) {
    assert.equal(futureReminderTime(value, now), null);
  }
  assert.equal(futureReminderTime("2026-11-19T10:00:00Z", now)?.toISOString(), "2026-11-19T10:00:00.000Z");
});
test("reminders require owner and message, with one reminder per owner/message", async () => {
  await assert.rejects(new Reminder({ dueAt: new Date() }).validate(), /user.*required|message.*required/);
  const doc = new Reminder({ user: "0123456789abcdef01234567", message: "1123456789abcdef01234567", dueAt: new Date() });
  await doc.validate();
  assert.equal(doc.notifiedAt, null);
  assert.ok(Reminder.schema.indexes().some(([keys, options]) => keys.user === 1 && keys.message === 1 && options.unique));
});
