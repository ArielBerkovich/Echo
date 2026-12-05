export type CalendarStatus = "pending" | "accepted" | "tentative" | "declined";
export const calendarStatusLabels = {
  pending: "calendarPending",
  accepted: "calendarAccepted",
  tentative: "calendarTentative",
  declined: "calendarDeclined",
} as const;

export type CalendarVisibility = "private" | "workspace";

export const calendarKindLabels = {
  event: "calendarStandardEvent",
  outOfOffice: "calendarOutOfOffice",
  focus: "calendarFocusTime",
} as const;

export type CalendarKind = keyof typeof calendarKindLabels;
export const calendarRepeatLabels = {
  daily: "calendarDaily",
  weekdays: "calendarWeekdays",
  weekly: "calendarWeekly",
  monthly: "calendarMonthly",
} as const;

export type CalendarFrequency = keyof typeof calendarRepeatLabels;
export type CalendarScope = "occurrence" | "following" | "series";

export type CalendarMeeting = {
  id: string;
  organizerId: string;
  calendarColor?: string;
  visibility: CalendarVisibility;
  title: string;
  description: string;
  kind?: CalendarKind;
  room?: string;
  allDayStart?: string | null;
  allDayEnd?: string | null;
  timeZone?: string | null;
  seriesId?: string | null;
  seriesException?: boolean;
  frequency?: CalendarFrequency | null;
  startsAt: string;
  endsAt: string;
  revision: number;
  guests: { userId: string; status: CalendarStatus }[];
};

export type CalendarInbox = {
  pending: (CalendarMeeting & { pendingCount: number })[];
  updates: {
    id: string; title: string; startsAt: string; allDayStart?: string;
    kind: "updated" | "canceled" | "removed"; meeting: CalendarMeeting | null;
  }[];
};

export type CalendarPerson = { id: string; displayName: string; username: string; avatarUrl?: string | null; hidden?: boolean; deprecated?: boolean };
export function isCalendarSelectable(person: CalendarPerson) {
  return !["system", "azure", "azure-bot"].includes(person.username);
}
export function isCalendarMember(person: CalendarPerson) {
  return !person.hidden && !person.deprecated && !["system", "azure", "azure-bot"].includes(person.username);
}

export type BusyBlock = { start: string; end: string };
const calendarTints = ["#43a9a0", "#9b82d3", "#cf995a", "#c678a3", "#6995d1", "#83a869"];

// The picker assigns each saved calendar its own slot in this palette.
export function calendarListTint(slot: number) {
  const palette = ["#43a9a0", "#cf995a", "#c678a3", "#83a869", "#db7565", "#a08be0", "#b8ab53", "#56b5ce"];
  return palette[slot] ?? `hsl(${(slot * 137.508) % 360} 60% 58%)`;
}

export function calendarPersonTint(id: string) {
  let hash = 0;
  for (const character of id) hash = (hash * 31 + character.codePointAt(0)!) >>> 0;
  return calendarTints[hash % calendarTints.length];
}

export const defaultNonWorkingDays = [5, 6];

export function calendarFirstWorkingDay(daysOff: readonly number[]) {
  for (let day = 0; day < 7; day++) {
    if (!daysOff.includes(day) && daysOff.includes((day + 6) % 7)) return day;
  }
  return 0;
}

export type CalendarBusyEntry = { id: string; color: string; startsAt: string; endsAt: string; busy: true; person: string };
export type CalendarTimeEntry = CalendarMeeting | CalendarBusyEntry;

export function calendarDay(date: Date, offset = 0) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}

export function calendarDateKey(date: Date) {
  const pad = (number: number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatCalendarEventDate(date: Date) {
  return calendarDateKey(date).split("-").reverse().join("/");
}

export function defaultMeetingStart(day: Date, now = new Date()) {
  if (calendarDateKey(day) !== calendarDateKey(now)) {
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9);
  }
  const start = new Date(now);
  start.setMinutes(now.getMinutes() < 30 ? 30 : 60, 0, 0);
  return start;
}

export function calendarDateTime(date: Date) {
  return `${calendarDateKey(date)}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function firstAvailableSlot(blocks: BusyBlock[], start: Date, end: Date, duration: number) {
  let candidate = start.getTime();
  for (const block of [...blocks].sort((a, b) => a.start.localeCompare(b.start))) {
    if (candidate + duration <= Date.parse(block.start)) break;
    candidate = Math.max(candidate, Date.parse(block.end));
  }
  return candidate + duration <= end.getTime() ? new Date(candidate) : null;
}
