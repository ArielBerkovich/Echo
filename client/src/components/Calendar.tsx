import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from "react";
import { useLocation, useNavigate } from "react-router";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { CakeIcon, CalendarDaysIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, Clock3Icon, GlobeIcon, ListIcon, MailIcon, Maximize2Icon, Minimize2Icon, PartyPopperIcon, PlusIcon, UsersIcon } from "lucide-react";
import { api } from "../api.js";
import { useI18n } from "../lib/i18n.js";
import { readJson, writeJson } from "../lib/storage.js";
import { getSocket } from "../socket.js";
import { calendarDateKey, calendarDay, calendarFirstWorkingDay, calendarKindLabels, calendarListTint, calendarStatusLabels, formatCalendarEventDate, isCalendarMember, isCalendarSelectable, defaultNonWorkingDays, type BusyBlock, type CalendarBusyEntry, type CalendarInbox, type CalendarMeeting, type CalendarPerson, type CalendarTimeEntry } from "../lib/calendarMeetings.js";
import AppErrorBoundary from "./AppErrorBoundary.js";
import Avatar from "./Avatar.js";
import CalendarPicker from "./CalendarPicker.js";
import CalendarTimeline from "./CalendarTimeline.js";
import "./Calendar.css";

const CalendarFullWeek = lazy(() => import("./CalendarFullWeek.js"));
const CalendarDatePicker = lazy(() => import("./CalendarDatePicker.js"));
const CalendarInvitationInbox = lazy(() => import("./CalendarInvitationInbox.js"));
const CalendarMeetingDialog = lazy(() => import("./CalendarMeetingDialog.js"));

const calendarViews = [
  ["month", "calendarMonth"],
  ["week", "calendarWeek"],
  ["day", "calendarDay"],
] as const;

type CalendarView = typeof calendarViews[number][0];

type Celebration = {
  id: string;
  date: string;
  name: string;
  avatarUrl?: string | null;
  kind: "birthday" | "workAnniversary";
};

type CalendarEvent = Celebration
  | { id: string; name: string; kind: "meeting"; meeting: CalendarMeeting }
  | { id: string; name: string; kind: "busy"; entry: CalendarBusyEntry };

function eventIcon(kind: CalendarEvent["kind"]) {
  if (kind === "busy") return Clock3Icon;
  if (kind === "birthday") return CakeIcon;
  return kind === "workAnniversary" ? PartyPopperIcon : UsersIcon;
}

export default function Calendar({ userId, users, nonWorkingDays = defaultNonWorkingDays }: { userId: string; users: CalendarPerson[]; nonWorkingDays?: number[] }) {
  const { language, t, translateError } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const today = new Date();
  const [anchor, setAnchor] = useState(() => calendarDay(today));
  const preferencesKey = `echo.calendar.preferences.${userId}`;
  const [preferences] = useState(() => readJson(preferencesKey, null));
  const [view, setView] = useState<CalendarView>(() =>
    calendarViews.some(([value]) => value === preferences?.view) ? preferences.view : "month");
  const [people, setPeople] = useState<string[]>(() => Array.isArray(preferences?.people)
    ? [...new Set<string>(preferences.people.filter(id => users.some(user => user.id === id && isCalendarSelectable(user))))]
    : []);
  const [colorSlots, setColorSlots] = useState(() => {
    const slots = new Map<string, number>();
    const used = new Set<number>();
    for (const id of people) {
      const slot = preferences?.colorSlots?.[id];
      if (Number.isSafeInteger(slot) && slot >= 0 && !used.has(slot)) {
        slots.set(id, slot);
        used.add(slot);
      }
    }
    for (const id of people) {
      if (slots.has(id)) continue;
      let slot = 0;
      while (used.has(slot)) slot++;
      slots.set(id, slot);
      used.add(slot);
    }
    return slots;
  });
  const calendarColors = new Map([...colorSlots].map(([id, slot]) => [id, calendarListTint(slot)]));
  const [visiblePeople, setVisiblePeople] = useState<string[]>(() => {
    const saved = Array.isArray(preferences?.visiblePeople) ? preferences.visiblePeople : preferences?.people;
    return Array.isArray(saved) ? [...new Set<string>(saved.filter(id =>
      typeof id === "string" && Array.isArray(preferences?.people) && preferences.people.includes(id)
      && users.some(user => user.id === id && isCalendarSelectable(user))))] : [];
  });
  const [showMine, setShowMine] = useState(preferences?.showMine !== false);
  const rescheduling = useRef(false);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; undo?: () => void } | null>(null);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [agendaOpen, setAgendaOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ meeting?: CalendarMeeting; date: Date; exactStart?: boolean; end?: Date; fromInbox?: boolean } | null>(null);
  const firstWeekday = calendarFirstWorkingDay(nonWorkingDays);
  const month = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const offset = (month.getDay() - firstWeekday + 7) % 7;
  const nextMonth = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1);
  const weekStart = calendarDay(anchor, -((anchor.getDay() - firstWeekday + 7) % 7));
  const weekEnd = calendarDay(weekStart, 7);
  const start = view === "month" ? month : view === "week" ? weekStart : anchor;
  const end = view === "month" ? nextMonth : view === "week" ? weekEnd : calendarDay(anchor, 1);
  const key = calendarDateKey(start);
  const endKey = calendarDateKey(end);
  const todayKey = calendarDateKey(today);
  const monthKeys = [...new Set([key.slice(0, 7), calendarDateKey(calendarDay(end, -1)).slice(0, 7)])];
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

  const inbox = useQuery<CalendarInbox>({
    queryKey: ["calendar-inbox", userId],
    queryFn: ({ signal }) => api.calendarInbox(signal),
    refetchInterval: 60_000,
  });
  const invitationCount = inbox.data?.pending?.length ?? 0;

  useEffect(() => {
    const socket = getSocket();
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: ["calendar-meetings", userId] });
      void queryClient.invalidateQueries({ queryKey: ["calendar-inbox", userId] });
    };
    socket.on("calendar:changed", refresh);
    socket.on("connect", refresh);
    return () => {
      socket.off("calendar:changed", refresh);
      socket.off("connect", refresh);
    };
  }, [queryClient, userId]);

  useEffect(() => {
    writeJson(preferencesKey, { view, people, visiblePeople, showMine, colorSlots: Object.fromEntries(colorSlots) });
  }, [preferencesKey, view, people, visiblePeople, showMine, colorSlots]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), feedback.undo ? 12_000 : 4500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const monthLabel = view === "week"
    ? new Intl.DateTimeFormat(language, { month: "short", day: "numeric", year: "numeric" }).formatRange(weekStart, calendarDay(weekEnd, -1))
    : view === "day"
      ? anchor.toLocaleDateString(language, { dateStyle: "long" })
      : month.toLocaleDateString(language, { month: "long", year: "numeric" });
  const weekday = new Intl.DateTimeFormat(language, { weekday: "short" });
  const longWeekday = new Intl.DateTimeFormat(language, { weekday: "long" });
  const fullDate = new Intl.DateTimeFormat(language, { dateStyle: "full" });
  const dayFromKey = (value: string) => new Date(`${value}T00:00:00`);
  const eventDate = (value: string) => formatCalendarEventDate(dayFromKey(value));
  const time = new Intl.DateTimeFormat(language, { timeStyle: "short" });
  const lastDay = new Date(nextMonth.getFullYear(), nextMonth.getMonth(), 0).getDate();
  const weekCount = Math.ceil((offset + lastDay) / 7);
  const byDate = new Map<string, CalendarEvent[]>();
  const visibleCelebrations = new Set<string>();
  for (const query of celebrations) {
    for (const event of query.data?.events ?? []) {
      const identity = `${event.id}:${event.date}`;
      if (event.date < key || event.date >= endKey || visibleCelebrations.has(identity)) continue;
      visibleCelebrations.add(identity);
      const events = byDate.get(event.date);
      if (events) events.push(event);
      else byDate.set(event.date, [event]);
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
      const date = calendarDateKey(day);
      const events = byDate.get(date);
      if (events) events.push(item);
      else byDate.set(date, [item]);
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
      addTimedEntry({ id: `busy:${calendarId}:${block.start}`, busy: true, color: calendarColors.get(calendarId) ?? calendarListTint(0), person: names.get(calendarId) ?? t("calendarUnknownGuest"), startsAt: block.start, endsAt: block.end });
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

  useEffect(() => {
    const eventId = new URLSearchParams(location.search).get("event");
    if (!eventId || dialog || isPending) return;
    const meeting = meetings.find(item => item.id === eventId);
    if (!meeting) return;
    setDialog({ meeting, date: new Date(meeting.startsAt) });
    navigate("/calendar", { replace: true });
  }, [location.search, navigate, dialog, isPending, meetings]);

  function goTo(date: Date) {
    setAnchor(date);
    setSelectedDay(null);
  }

  function inspectDay(date: string | null) {
    setSelectedDay(date);
    if (date) setAgendaOpen(true);
  }

  function selectDate(date: Date) {
    setAnchor(date);
    inspectDay(calendarDateKey(date));
  }

  function togglePerson(id: string) {
    const removing = people.includes(id);
    setPeople(previous => removing ? previous.filter(value => value !== id) : [...previous, id]);
    setColorSlots(previous => {
      const next = new Map(previous);
      if (removing) next.delete(id);
      else if (!next.has(id)) {
        const used = new Set(next.values());
        let slot = 0;
        while (used.has(slot)) slot++;
        next.set(id, slot);
      }
      return next;
    });
    if (removing) setVisiblePeople(previous => previous.filter(value => value !== id));
  }

  function changeView(next: CalendarView) {
    if (selectedDay) setAnchor(new Date(`${selectedDay}T00:00:00`));
    setView(next);
  }

  function openMeeting(meeting: CalendarMeeting, fromInbox = false) {
    setDialog({ meeting, date: new Date(meeting.startsAt), fromInbox });
  }

  async function reschedule(meeting: CalendarMeeting, start: Date, end: Date, restore?: CalendarMeeting) {
    if (rescheduling.current) return false;
    rescheduling.current = true;
    try {
      const response: { meeting: CalendarMeeting } = await api.rescheduleCalendarMeeting(meeting.id, {
        revision: meeting.revision, startsAt: start.toISOString(), endsAt: end.toISOString(),
        ...(restore ? { restoreException: Boolean(restore.seriesException) } : {}),
      });
      setFeedback(restore ? { message: t("calendarScheduleRestored") } : {
        message: t("calendarEventUpdated"),
        undo: () => {
          setFeedback(null);
          void reschedule(response.meeting, new Date(meeting.startsAt), new Date(meeting.endsAt), meeting);
        },
      });
      return true;
    } catch (error) {
      setFeedback({ message: translateError(error.message) });
      return false;
    } finally {
      rescheduling.current = false;
      void queryClient.invalidateQueries({ queryKey: ["calendar-meetings", userId] });
      void queryClient.invalidateQueries({ queryKey: ["calendar-inbox", userId] });
    }
  }

  function eventLabel(event: CalendarEvent) {
    if (event.kind === "busy") return `${t("calendarBusy")} · ${time.formatRange(new Date(event.entry.startsAt), new Date(event.entry.endsAt))}`;
    if (event.kind === "meeting") {
      const status = event.meeting.guests.find(guest => guest.userId === userId)?.status;
      const label = event.meeting.allDayStart ? t("calendarAllDay") : time.formatRange(new Date(event.meeting.startsAt), new Date(event.meeting.endsAt));
      return [label, event.meeting.room, event.meeting.kind && event.meeting.kind !== "event" && t(calendarKindLabels[event.meeting.kind]),
        status && t(calendarStatusLabels[status]),
        event.meeting.visibility === "workspace" && t("calendarWorkspaceEvent")].filter(Boolean).join(" · ");
    }
    return t(event.kind === "birthday" ? "birthday" : "calendarWorkAnniversary");
  }

  const activeDate = selectedDay ? dayFromKey(selectedDay) : anchor;
  const timelineDays = view === "month" ? [] : Array.from({ length: view === "week" ? 7 : 1 }, (_, index) => {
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

  return (
    <section className="echo-calendar" data-expanded={expanded || undefined} aria-labelledby="calendar-heading">
      <header className="echo-calendar-header">
        <div className="echo-calendar-title">
          <CalendarDaysIcon size={21} aria-hidden="true" />
          <h1 id="calendar-heading">{t("calendar")}</h1>
        </div>
        <div className="echo-calendar-controls">
          <button type="button" onClick={() => goTo(calendarDay(today))}>{t("calendarToday")}</button>
          {[-1, 1].map((step) => {
            const label = t(view === "week"
              ? step < 0 ? "calendarPreviousWeek" : "calendarNextWeek"
              : view === "day"
                ? step < 0 ? "calendarPreviousDay" : "calendarNextDay"
                : step < 0 ? "calendarPreviousMonth" : "calendarNextMonth");
            const Icon = (step < 0) !== (language === "he") ? ChevronLeftIcon : ChevronRightIcon;
            return (
              <button key={step} type="button" aria-label={label} title={label}
                disabled={step < 0 ? key.slice(0, 7) <= "1000-01" : monthKeys.at(-1) >= "9999-12"}
                onClick={() => goTo(view === "month" ? new Date(month.getFullYear(), month.getMonth() + step, 1) : calendarDay(anchor, step * (view === "week" ? 7 : 1)))}>
                <Icon size={18} aria-hidden="true" />
              </button>
            );
          })}
        </div>
        <h2 className="echo-calendar-period" aria-live="polite">
          <button type="button" title={t("calendarJumpToDate")} aria-haspopup="dialog" aria-expanded={datePickerOpen}
            aria-label={`${t("calendarJumpToDate")} · ${monthLabel}`} onClick={() => setDatePickerOpen(true)}>
            {monthLabel}<ChevronDownIcon size={16} aria-hidden="true" />
          </button>
        </h2>
        <div className="echo-calendar-controls echo-calendar-view-controls">
          <div className="echo-calendar-view-switch" role="group" aria-label={t("calendarView")}>
            {calendarViews.map(([option, label]) => (
              <button key={option} type="button" aria-pressed={view === option} onClick={() => changeView(option)}>{t(label)}</button>
            ))}
          </div>
          <select aria-label={t("calendarView")} value={view} onChange={event => changeView(event.target.value as CalendarView)}>
            {calendarViews.map(([option, label]) => <option key={option} value={option}>{t(label)}</option>)}
          </select>
          <div className="echo-calendar-secondary-actions">
            <div id="echo-calendar-secondary-menu" className="echo-calendar-secondary-menu">
              <button type="button" className="echo-calendar-inbox-trigger" aria-label={t(expanded ? "calendarRestoreLayout" : "calendarExpand")}
                title={t(expanded ? "calendarRestoreLayout" : "calendarExpand")} aria-pressed={expanded} onClick={() => setExpanded(value => !value)}>
                {expanded ? <Minimize2Icon size={17} aria-hidden="true" /> : <Maximize2Icon size={17} aria-hidden="true" />}
                <span>{t(expanded ? "calendarRestoreLayout" : "calendarExpand")}</span>
              </button>
              <button type="button" className="echo-calendar-inbox-trigger" aria-label={t("calendarEvents")} title={t("calendarEvents")}
                aria-expanded={agendaOpen && !expanded} aria-controls="echo-calendar-agenda" onClick={() => { setExpanded(false); setAgendaOpen(open => expanded || !open); }}>
                <ListIcon size={17} aria-hidden="true" /><span>{t("calendarEvents")}</span>
              </button>
              <button type="button" className="echo-calendar-inbox-trigger" aria-label={t("calendarInbox")} title={t("calendarInbox")}
                aria-haspopup="dialog" aria-expanded={inboxOpen} onClick={() => { void inbox.refetch(); setInboxOpen(true); }}>
                <MailIcon size={17} aria-hidden="true" /><span>{t("calendarInbox")}</span>
                {invitationCount > 0 && <span className="echo-calendar-inbox-badge">{invitationCount}</span>}
              </button>
            </div>
          </div>
          <button type="button" onClick={() => setDialog({ date: activeDate })}>
            <PlusIcon size={16} aria-hidden="true" />{t("calendarCreateEvent")}
          </button>
        </div>
      </header>
      <div className="echo-calendar-layout" data-agenda-open={agendaOpen && !expanded || undefined} data-expanded={expanded || undefined}>
        <aside className="echo-calendar-navigation" hidden={expanded} aria-label={t("calendarNavigation")}>
          <CalendarPicker users={users} userId={userId} selected={people} colors={calendarColors} visible={visiblePeople} showMine={showMine}
            onToggleMine={() => setShowMine(value => !value)}
            onToggle={togglePerson}
            onRemove={togglePerson}
            onToggleVisibility={id => setVisiblePeople(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id])} />
        </aside>
        {view === "week" ? (
          <AppErrorBoundary fallback={t("calendarLoadError")} resetKey={key}>
            <Suspense fallback={<div className="echo-calendar-month echo-full-week-loading" role="status">{t("loading")}</div>}>
              <CalendarFullWeek key={key} days={timelineDays} nonWorkingDays={nonWorkingDays} selectedDay={selectedDay} userId={userId}
                onSelectDay={date => inspectDay(date === selectedDay ? null : date)}
                onCreate={(date, end) => setDialog({ date, end, exactStart: true })} onOpen={openMeeting} onReschedule={reschedule} />
            </Suspense>
          </AppErrorBoundary>
        ) : view === "day" ? (
          <CalendarTimeline days={timelineDays} nonWorkingDays={nonWorkingDays} selectedDay={selectedDay} userId={userId}
            onSelectDay={date => inspectDay(date === selectedDay ? null : date)}
            onCreate={(date, end) => setDialog({ date, end, exactStart: true })} onOpen={openMeeting} onReschedule={reschedule} />
        ) : <div className="echo-calendar-month">
          <div className="echo-calendar-weekdays">
            {Array.from({ length: 7 }, (_, index) => (
              <span key={index} className="echo-calendar-weekday" data-weekend={nonWorkingDays.includes((firstWeekday + index) % 7) || undefined}>
                {weekday.format(new Date(2024, 0, 7 + firstWeekday + index))}
                {nonWorkingDays.includes((firstWeekday + index) % 7) && <small>{t("calendarNonWorkingDay")}</small>}
              </span>
            ))}
          </div>
          <div className="echo-calendar-grid">
            {Array.from({ length: weekCount * 7 }, (_, index) => {
              const day = index - offset + 1;
              if (day < 1 || day > lastDay) {
                const adjacent = new Date(month.getFullYear(), month.getMonth(), day);
                return (
                  <div key={day} className="echo-calendar-day echo-calendar-adjacent" aria-hidden="true">
                    <span className="echo-calendar-number">{adjacent.getDate()}</span>
                  </div>
                );
              }
              const current = calendarDay(month, day - 1);
              const date = calendarDateKey(current);
              const events = byDate.get(date);
              const previewCount = 2;
              return (
                <div key={day} className="echo-calendar-day" data-selected={date === selectedDay || undefined} data-weekend={nonWorkingDays.includes(current.getDay()) || undefined} data-today={date === todayKey || undefined}>
                  <button type="button" className="echo-calendar-day-select"
                    aria-current={date === todayKey ? "date" : undefined}
                    aria-pressed={date === selectedDay}
                    aria-label={[fullDate.format(current), events?.filter(event => event.kind !== "meeting")
                      .map(event => `${eventLabel(event)} · ${event.name}`).join(", ")].filter(Boolean).join(" — ")}
                    onClick={() => inspectDay(date === selectedDay ? null : date)}>
                    <span className="echo-calendar-number">{current.getDate()}</span>
                  </button>
                  <button type="button" className="echo-calendar-cell-add" title={t("calendarCreateEvent")}
                    aria-label={`${t("calendarCreateEvent")} · ${fullDate.format(current)}`} onClick={() => setDialog({ date: current })}>
                    <PlusIcon size={15} aria-hidden="true" />
                  </button>
                  {events && (
                    <div className="echo-calendar-previews">
                      {events.slice(0, previewCount).map((event) => {
                        const Icon = event.kind === "meeting" && event.meeting.visibility === "workspace" ? GlobeIcon : eventIcon(event.kind);
                        const className = `echo-calendar-event echo-calendar-event-${event.kind}`;
                        if (event.kind === "meeting") {
                          const status = event.meeting.guests.find(guest => guest.userId === userId)?.status;
                          return (
                            <button key={event.id} type="button" className={className} style={{ "--calendar-event-color": event.meeting.calendarColor } as CSSProperties}
                              data-status={status} data-visibility={event.meeting.visibility} data-kind={event.meeting.kind}
                              aria-label={`${event.name} · ${eventLabel(event)} · ${fullDate.format(current)}`}
                              onClick={() => openMeeting(event.meeting)}>
                              <Icon size={13} aria-hidden="true" />
                              <bdi>{event.name}</bdi>
                            </button>
                          );
                        }
                        return (
                          <span key={event.id} className={className} aria-hidden="true"
                            style={event.kind === "busy" ? { "--calendar-person-tint": event.entry.color } as CSSProperties
                            : undefined}>
                            <Icon size={13} /><bdi>{event.name}</bdi>
                          </span>
                        );
                      })}
                      {events.length > previewCount && <button type="button" className="echo-calendar-more" dir="ltr"
                        aria-label={`${t("calendarEvents")} · ${fullDate.format(current)}`} onClick={() => inspectDay(date)}>
                        +{events.length - previewCount}
                      </button>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>}
        <div id="echo-calendar-agenda" className="echo-calendar-agenda" hidden={!agendaOpen || expanded} aria-busy={isPending}>
          <div className="echo-calendar-agenda-heading">
            <div>
              <h2 id="calendar-agenda-heading">{selectedDay ? longWeekday.format(activeDate) : t("calendarEvents")}</h2>
              {selectedDay && <time dateTime={selectedDay} dir="ltr">{eventDate(selectedDay)}</time>}
            </div>
            {selectedDay && view !== "day" && <button type="button" className="echo-calendar-period-reset"
              onClick={() => setSelectedDay(null)}>{t(view === "week" ? "calendarShowWeek" : "calendarShowMonth")}</button>}
          </div>
          <div key={selectedDay || key} className="echo-calendar-agenda-scroll" role="region" aria-labelledby="calendar-agenda-heading" tabIndex={0}>
            {schedules.slice(1).some(query => query.isPending) && <p role="status">{t("loading")}</p>}
            {schedules.slice(1).some(query => query.isError) && <p role="alert">
              {t("calendarOverlayLoadError")} <button type="button" onClick={() => {
                schedules.slice(1).filter(query => query.isError).forEach(query => { void query.refetch(); });
              }}>{t("calendarRetry")}</button>
            </p>}
            {isPending ? <p role="status">{t("loading")}</p> : isError ? (
              <div role="alert"><p>{t("calendarLoadError")}</p><button type="button" onClick={() => { schedules.forEach(query => { void query.refetch(); }); celebrations.forEach(query => { void query.refetch(); }); }}>{t("calendarRetry")}</button></div>
            ) : agenda.length === 0 ? (
              <div className="echo-calendar-agenda-empty">
                <CalendarDaysIcon size={20} aria-hidden="true" />
                <p>{t(selectedDay ? "calendarNoEventsDay" : "calendarNoEventsPeriod")}</p>
              </div>
            ) : agenda.map(([date, events]) => (
              <div className="echo-calendar-date" key={date}>
                {!selectedDay && <h3><span>{longWeekday.format(dayFromKey(date))}</span><time dateTime={date} dir="ltr">{eventDate(date)}</time></h3>}
                <ul>
                  {events.map((event) => {
                    const Icon = event.kind === "meeting" && event.meeting.visibility === "workspace" ? GlobeIcon : eventIcon(event.kind);
                    const celebration = event.kind === "birthday" || event.kind === "workAnniversary";
                    return (
                      <li key={event.id} data-event-kind={event.kind}>
                        {celebration ? (
                          <span className="echo-calendar-celebration-avatar" aria-hidden="true">
                            <Avatar name={event.name} src={event.avatarUrl} size={32} />
                            <span className={`echo-calendar-event echo-calendar-event-${event.kind}`}>
                              <Icon size={10} />
                            </span>
                          </span>
                        ) : (
                          <span className={`echo-calendar-event echo-calendar-event-${event.kind}`}
                            data-kind={event.kind === "meeting" ? event.meeting.kind : undefined}
                            data-visibility={event.kind === "meeting" ? event.meeting.visibility : undefined}
                            style={event.kind === "busy" ? { "--calendar-person-tint": event.entry.color } as CSSProperties
                            : event.kind === "meeting" ? { "--calendar-event-color": event.meeting.calendarColor } as CSSProperties : undefined}>
                            <Icon size={16} aria-hidden="true" />
                          </span>
                        )}
                        {event.kind === "meeting" ? (
                          <button type="button" className="echo-calendar-meeting-detail" onClick={() => openMeeting(event.meeting)}><strong dir="auto">{event.name}</strong><span>{eventLabel(event)}</span></button>
                        ) : <div><strong dir="auto">{event.name}</strong><span>{eventLabel(event)}</span></div>}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </div>
      {dialog && <Suspense fallback={<span role="status">{t("loading")}</span>}><CalendarMeetingDialog nonWorkingDays={nonWorkingDays} meeting={dialog.meeting} date={dialog.date} exactStart={dialog.exactStart} initialEnd={dialog.end} inviteId={visiblePeople.length === 1 && users.some(person => person.id === visiblePeople[0] && isCalendarMember(person)) ? visiblePeople[0] : null} userId={userId} users={users}
        onClose={() => {
          if (dialog.fromInbox) setInboxOpen(true);
          setDialog(null);
        }} onSuccess={message => setFeedback({ message })} onChanged={() => {
          void queryClient.invalidateQueries({ queryKey: ["calendar-meetings", userId] });
          void queryClient.invalidateQueries({ queryKey: ["calendar-inbox", userId] });
        }} /></Suspense>}
      {inboxOpen && <Suspense fallback={<span role="status">{t("loading")}</span>}>
        <CalendarInvitationInbox data={inbox.data} loading={inbox.isPending} error={inbox.isError}
          onRetry={() => { void inbox.refetch(); }} onClose={() => setInboxOpen(false)}
          onOpen={meeting => { setInboxOpen(false); openMeeting(meeting, true); }} onRespond={async () => {
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ["calendar-meetings", userId] }),
              queryClient.invalidateQueries({ queryKey: ["calendar-inbox", userId] }),
            ]);
          }} />
      </Suspense>}
      {datePickerOpen && <Suspense fallback={<span role="status">{t("loading")}</span>}>
        <CalendarDatePicker date={activeDate} firstDay={firstWeekday}
          onSelect={date => { selectDate(date); setDatePickerOpen(false); }}
          onClose={() => setDatePickerOpen(false)} />
      </Suspense>}
      <div className={feedback ? "echo-calendar-feedback" : "sr-only"}>
        <span role="status">{feedback?.message}</span>
        {feedback?.undo && <button type="button" onClick={feedback.undo}>{t("calendarUndo")}</button>}
      </div>
    </section>
  );
}
