import assert from "node:assert/strict";
import { test } from "node:test";
import { type CalendarMeeting } from "./calendarMeetings.js";
import { draggedTimeRange, placeMeetings } from "./calendarTimeline.js";

test("places overlapping meetings side by side and clips overnight meetings to the day", () => {
  const day = new Date(2026, 11, 2);
  const at = (date: number, hour: number, minute = 0) => new Date(2026, 11, date, hour, minute).toISOString();
  const meeting = (id: string, startsAt: string, endsAt: string): CalendarMeeting => ({
    id, startsAt, endsAt, title: id, organizerId: "owner", visibility: "private", guests: [], description: "", revision: 0,
  });
  const events = placeMeetings([
    meeting("overnight", at(1, 22), at(2, 9)),
    meeting("overlap", at(2, 8), at(2, 10)),
    meeting("later", at(2, 10), at(2, 10, 30)),
  ], day);
  assert.deepEqual(events.map(({ from, to, lane, lanes }) => [from, to, lane, lanes]), [
    [0, 540, 0, 2], [480, 600, 1, 2], [600, 630, 0, 1],
  ]);
});

test("dragged ranges snap to quarter hours in either direction and stay inside the timeline", () => {
  assert.deepEqual(draggedTimeRange(542, 605, 480, 1200), { from: 540, to: 615 });
  assert.deepEqual(draggedTimeRange(605, 542, 480, 1200), { from: 540, to: 615 });
  assert.deepEqual(draggedTimeRange(460, 1220, 480, 1200), { from: 480, to: 1200 });
});
