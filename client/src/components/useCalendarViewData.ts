import { useQueries } from "@tanstack/react-query";
import { api } from "../api.js";
import { calendarDateKey, calendarDay, calendarListTint, type BusyBlock, type CalendarBusyEntry, type CalendarMeeting, type CalendarPerson, type CalendarTimeEntry } from "../lib/calendarMeetings.js";

type Celebration = {
  id: string;
  date: string;
  name: string;
  avatarUrl?: string | null;
  kind: "birthday" | "workAnniversary";
};

export type CalendarEvent = Celebration
  | { id: string; name: string; kind: "meeting"; meeting: CalendarMeeting }
  | { id: string; name: string; kind: "busy"; entry: CalendarBusyEntry };

type Options = {
  userId: string;
  monthKeys: string[];
  start: Date;
  end: Date;
  key: string;
  endKey: string;
  visiblePeople: string[];
  showMine: boolean;
  calendarColors: Map<string, string>;
  users: CalendarPerson[];
  selectedDay: string | null;
  dayCount: number;
  unknownGuest: string;
};

function addToDate(events: Map<string, CalendarEvent[]>, date: string, item: CalendarEvent) {
  const dayEvents = events.get(date);
  if (dayEvents) dayEvents.push(item);
  else events.set(date, [item]);
}

export default function useCalendarViewData({ userId, monthKeys, start, end, key, endKey, visiblePeople, showMine, calendarColors, users, selectedDay, dayCount, unknownGuest }: Options) {
  const celebrations = useQueries({
    queries: monthKeys.map(monthKey => ({
      queryKey: ["calendar", userId, monthKey],
      queryFn: ({ signal }): Promise<{ events: Celebration[] }> => api.calendar(monthKey, signal),
      gcTime: 0,
    })),
  });
  const schedules = useQueries({
    queries: [null, ...visiblePeople].map(person => ({
      queryKey: ["calendar-meetings", userId, person, start.toISOString(), end.toISOString(), key, endKey],
      queryFn: ({ signal }): Promise<{ meetings: CalendarMeeting[]; busy: BusyBlock[] }> =>
        api.calendarMeetings(start.toISOString(), end.toISOString(), key, endKey, person, signal),
      refetchInterval: person ? 30_000 : false,
      gcTime: 0,
    })),
  });

  const byDate = new Map<string, CalendarEvent[]>();
  const visibleCelebrations = new Set<string>();
  for (const query of celebrations) {
    for (const event of query.data?.events ?? []) {
      const identity = `${event.id}:${event.date}`;
      if (event.date < key || event.date >= endKey || visibleCelebrations.has(identity)) continue;
      visibleCelebrations.add(identity);
      addToDate(byDate, event.date, event);
    }
  }

  function addTimedEntry(entry: CalendarTimeEntry) {
    const allDay = "allDayStart" in entry && entry.allDayStart && entry.allDayEnd;
    const entryStart = new Date(allDay ? `${entry.allDayStart}T00:00:00` : entry.startsAt);
    const entryEnd = new Date(allDay ? `${entry.allDayEnd}T00:00:00` : entry.endsAt);
    const item: CalendarEvent = "busy" in entry
      ? { id: entry.id, kind: "busy", name: entry.person, entry }
      : { id: entry.id, kind: "meeting", name: entry.title, meeting: entry };
    for (let day = calendarDay(new Date(Math.max(start.getTime(), entryStart.getTime())));
      day < end && day < entryEnd; day = calendarDay(day, 1)) {
      addToDate(byDate, calendarDateKey(day), item);
    }
  }

  const visibleMeetings = new Set<string>();
  const names = new Map(users.map(user => [user.id, user.displayName]));
  for (const [index, schedule] of schedules.entries()) {
    const calendarId = visiblePeople[index - 1];
    for (const meeting of schedule.data?.meetings ?? []) {
      if (visibleMeetings.has(meeting.id) || (!index && !showMine && meeting.visibility !== "workspace")) continue;
      visibleMeetings.add(meeting.id);
      addTimedEntry({ ...meeting, calendarColor: meeting.visibility === "workspace" ? "#827bc7"
        : calendarId ? calendarColors.get(calendarId) : undefined });
    }
    if (!calendarId) continue;
    for (const block of schedule.data?.busy ?? []) {
      addTimedEntry({ id: `busy:${calendarId}:${block.start}`, busy: true, color: calendarColors.get(calendarId) ?? calendarListTint(0), person: names.get(calendarId) ?? unknownGuest, startsAt: block.start, endsAt: block.end });
    }
  }

  for (const events of byDate.values()) {
    events.sort((a, b) => {
      const startTime = (event: CalendarEvent) => event.kind === "busy" ? event.entry.startsAt
        : event.kind === "meeting" && !event.meeting.allDayStart ? event.meeting.startsAt : "";
      return startTime(a).localeCompare(startTime(b));
    });
  }

  const agenda = [...byDate].filter(([date]) => !selectedDay || date === selectedDay)
    .sort(([a], [b]) => a.localeCompare(b));
  const isPending = schedules[0].isPending || celebrations.some(query => query.isPending);
  const isError = schedules[0].isError || celebrations.some(query => query.isError);
  const meetings = schedules.flatMap(schedule => schedule.data?.meetings ?? []);
  const timelineDays = Array.from({ length: dayCount }, (_, index) => {
    const date = calendarDay(start, index);
    const events = byDate.get(calendarDateKey(date)) ?? [];
    return {
      date,
      celebrations: events.filter(event => event.kind === "birthday" || event.kind === "workAnniversary"),
      allDayEvents: events.flatMap(event => event.kind === "meeting" && event.meeting.allDayStart ? [event.meeting] : []),
      meetings: events.flatMap<CalendarTimeEntry>(event =>
        event.kind === "meeting" && !event.meeting.allDayStart ? [event.meeting] : event.kind === "busy" ? [event.entry] : []),
    };
  });

  return { celebrations, schedules, byDate, agenda, isPending, isError, meetings, timelineDays };
}
