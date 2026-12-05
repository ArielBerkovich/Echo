import { calendarDay, type CalendarTimeEntry } from "./calendarMeetings.js";

export function localMinute(date: Date) {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

export function meetingMinutes(meeting: CalendarTimeEntry, day: Date) {
  const start = new Date(meeting.startsAt);
  const end = new Date(meeting.endsAt);
  const next = calendarDay(day, 1);
  const from = start < day ? 0 : localMinute(start);
  const to = end >= next ? 1440 : localMinute(end);
  // The repeated hour at the end of daylight saving time shares a row.
  return { from, to: Math.min(1440, Math.max(from + 1, to)) };
}

export function placeMeetings(meetings: CalendarTimeEntry[], day: Date) {
  const events = meetings.map(meeting => ({ meeting, ...meetingMinutes(meeting, day), lane: 0, lanes: 1 }))
    .sort((a, b) => a.from - b.from || b.to - a.to);
  let group: typeof events = [];
  let laneEnds: number[] = [];
  let groupEnd = 0;

  function finishGroup() {
    for (const event of group) event.lanes = laneEnds.length;
    group = [];
    laneEnds = [];
  }

  for (const event of events) {
    if (event.from >= groupEnd) finishGroup();
    let lane = laneEnds.findIndex(end => end <= event.from);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = event.to;
    event.lane = lane;
    group.push(event);
    groupEnd = Math.max(groupEnd, event.to);
  }
  finishGroup();
  return events;
}

export function draggedTimeRange(origin: number, current: number, first: number, last: number) {
  const quarter = 15;
  const from = Math.min(last - quarter, Math.max(first, Math.floor(Math.min(origin, current) / quarter) * quarter));
  const to = Math.min(last, Math.max(from + quarter, Math.ceil(Math.max(origin, current) / quarter) * quarter));
  return { from, to };
}
