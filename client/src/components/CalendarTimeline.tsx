import { useEffect, useRef, useState, type PointerEvent, type CSSProperties } from "react";
import { CakeIcon, CalendarDaysIcon, PartyPopperIcon, PlusIcon } from "lucide-react";
import { useI18n } from "../lib/i18n.js";
import { calendarDateKey, calendarStatusLabels, type CalendarMeeting, type CalendarTimeEntry } from "../lib/calendarMeetings.js";
import { draggedTimeRange, localMinute, placeMeetings } from "../lib/calendarTimeline.js";

type TimelineDay = {
  date: Date;
  celebrations: { id: string; name: string; kind: "birthday" | "workAnniversary" }[];
  meetings: CalendarTimeEntry[];
  allDayEvents: CalendarMeeting[];
};

export type CalendarTimelineProps = {
  days: TimelineDay[];
  nonWorkingDays: number[];
  selectedDay: string | null;
  userId: string;
  onSelectDay: (date: string) => void;
  onCreate: (date: Date, end?: Date) => void;
  onOpen: (meeting: CalendarMeeting) => void;
  onReschedule: (meeting: CalendarMeeting, start: Date, end: Date) => void;
};

export default function CalendarTimeline({ days, nonWorkingDays, selectedDay, userId, onSelectDay, onCreate, onOpen, onReschedule }: CalendarTimelineProps) {
  const { t, language } = useI18n();
  const gesture = useRef<{ pointer: number; date: Date; y: number; minute: number; dragged: boolean } | null>(null);
  const swallowClick = useRef(false);
  const swallowMeetingClick = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  const meetingDrag = useRef<{
    pointer: number; meeting: CalendarMeeting; date: Date; x: number; y: number;
    resize: boolean; range?: { start: Date; end: Date };
  } | null>(null);
  const [selection, setSelection] = useState<{ day: string; from: number; to: number; title?: string } | null>(null);
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setToday(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const weekday = new Intl.DateTimeFormat(language, { weekday: "short" });
  const fullDate = new Intl.DateTimeFormat(language, { dateStyle: "full" });
  const time = new Intl.DateTimeFormat(language, { timeStyle: "short" });
  const dates = days.map(day => ({ ...day, events: placeMeetings(day.meetings, day.date) }));
  let first = 8;
  let last = 20;
  for (const day of dates) {
    for (const event of day.events) {
      first = Math.min(first, Math.floor(event.from / 60));
      last = Math.max(last, Math.ceil(event.to / 60));
    }
  }
  const hours = Array.from({ length: last - first }, (_, index) => first + index);
  const span = (last - first) * 60;
  const todayKey = calendarDateKey(today);
  const now = localMinute(today);
  const position = (minute: number) => `${(minute - first * 60) / span * 100}%`;
  const hourDate = (date: Date, hour: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour);

  const dateAt = (date: Date, minute: number) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, minute);

  function minuteAt(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return first * 60 + span * (event.clientY - rect.top) / rect.height;
  }

  function startDrag(event: PointerEvent<HTMLDivElement>, date: Date) {
    swallowClick.current = false;
    const button = (event.target as Element).closest("button");
    if (event.pointerType !== "mouse" || event.button !== 0 || !button || button.disabled) return;
    button.setPointerCapture(event.pointerId);
    gesture.current = { pointer: event.pointerId, date, y: event.clientY, minute: minuteAt(event), dragged: false };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId || (!active.dragged && Math.abs(event.clientY - active.y) < 5)) return;
    active.dragged = true;
    const range = draggedTimeRange(active.minute, minuteAt(event), first * 60, last * 60);
    setSelection({ day: calendarDateKey(active.date), ...range });
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    gesture.current = null;
    setSelection(null);
    if (cancelled || !active.dragged) return;
    swallowClick.current = true;
    const range = draggedTimeRange(active.minute, minuteAt(event), first * 60, last * 60);
    const start = dateAt(active.date, range.from);
    const end = dateAt(active.date, range.to);
    if (end > start) onCreate(start, end);
  }

  function startMeetingDrag(event: PointerEvent<HTMLButtonElement>, meeting: CalendarMeeting, date: Date) {
    swallowMeetingClick.current = false;
    if (event.pointerType !== "mouse" || event.button !== 0 || meeting.organizerId !== userId) return;
    const resize = (event.target as Element).closest(".echo-calendar-resize-handle") !== null;
    const startsHere = calendarDateKey(new Date(meeting.startsAt)) === calendarDateKey(date);
    if (!startsHere && !resize) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    meetingDrag.current = { pointer: event.pointerId, meeting, date, resize, x: event.clientX, y: event.clientY };
  }

  function moveMeetingDrag(event: PointerEvent<HTMLButtonElement>) {
    const active = meetingDrag.current;
    const timeline = body.current;
    if (!timeline || !active || active.pointer !== event.pointerId) return;
    const distance = Math.hypot(event.clientX - active.x, event.clientY - active.y);
    if (!active.range && distance < 5) return;
    const bounds = timeline.getBoundingClientRect();
    const shift = (event.clientY - active.y) / bounds.height * span;
    const initialStart = new Date(active.meeting.startsAt);
    const initialEnd = new Date(active.meeting.endsAt);
    let day = active.date;
    let start = initialStart;
    let end = initialEnd;
    const snap = (minute: number) => Math.round(minute / 15) * 15;
    if (active.resize) {
      const endMinute = initialEnd >= dateAt(day, 1440) ? 1440 : localMinute(initialEnd);
      const minimum = initialStart >= dateAt(day, 0) ? localMinute(initialStart) + 15 : first * 60;
      end = dateAt(day, Math.min(last * 60, Math.max(minimum, snap(endMinute + shift))));
      if (end <= start) return;
    } else {
      const column = Array.from(timeline.querySelectorAll<HTMLElement>("[data-calendar-day]")).find(node => {
        const rect = node.getBoundingClientRect();
        return event.clientX >= rect.left && event.clientX < rect.right;
      });
      if (column?.dataset.calendarDay) day = new Date(`${column.dataset.calendarDay}T00:00:00`);
      const minute = Math.min(last * 60 - 15, Math.max(first * 60, snap(localMinute(initialStart) + shift)));
      start = dateAt(day, minute);
      end = new Date(start.getTime() + initialEnd.getTime() - initialStart.getTime());
    }
    active.range = { start, end };
    const from = start < dateAt(day, 0) ? first * 60 : Math.max(first * 60, localMinute(start));
    const to = end >= dateAt(day, 1440) ? last * 60 : Math.min(last * 60, localMinute(end));
    setSelection({ day: calendarDateKey(day), from, to: Math.max(from + 1, to), title: active.meeting.title });
  }

  function finishMeetingDrag(event: PointerEvent<HTMLButtonElement>, canceled = false) {
    const active = meetingDrag.current;
    if (!active || active.pointer !== event.pointerId) return;
    meetingDrag.current = null;
    setSelection(null);
    if (!active.range || canceled) return;
    swallowMeetingClick.current = true;
    const { start, end } = active.range;
    if (start.toISOString() !== active.meeting.startsAt || end.toISOString() !== active.meeting.endsAt) {
      onReschedule(active.meeting, start, end);
    }
  }

  return (
    <div className={`echo-calendar-month echo-calendar-timeline ${days.length === 1 ? "echo-calendar-timeline-single" : "echo-calendar-week"}`}>
      <div className="echo-calendar-timeline-head">
        <span aria-hidden="true" />
        {dates.map(({ date }) => {
          const key = calendarDateKey(date);
          return (
            <button key={key} type="button" className="echo-calendar-timeline-date" aria-current={key === todayKey ? "date" : undefined}
              aria-pressed={key === selectedDay} aria-label={fullDate.format(date)} onClick={() => onSelectDay(key)}>
              <span>{weekday.format(date)}</span><span className="echo-calendar-timeline-number">{date.getDate()}</span>
              {nonWorkingDays.includes(date.getDay()) && <small>{t("calendarNonWorkingDay")}</small>}
            </button>
          );
        })}
      </div>
      <div className="echo-calendar-timeline-all-day">
        <span>{t("calendarAllDay")}</span>
        {dates.map(({ date, celebrations, allDayEvents }) => {
          const key = calendarDateKey(date);
          const total = celebrations.length + allDayEvents.length;
          if (!total) return <span key={key} />;
          const meeting = allDayEvents[0];
          const celebration = celebrations[0];
          const Icon = meeting ? CalendarDaysIcon : celebration?.kind === "birthday" ? CakeIcon : PartyPopperIcon;
          return (
            <div key={key} className="echo-calendar-all-day-cell">
              <button type="button" className="echo-calendar-timeline-celebrations"
                onClick={() => meeting ? onOpen(meeting) : onSelectDay(key)}
                aria-label={`${meeting?.title ?? celebration.name} · ${t("calendarAllDay")} · ${fullDate.format(date)}`}>
                <span className={`echo-calendar-event echo-calendar-event-${meeting ? "meeting" : celebration.kind}`}
                  data-kind={meeting?.kind} data-visibility={meeting?.visibility}>
                  <Icon size={13} aria-hidden="true" /><bdi>{meeting?.title ?? celebration.name}</bdi>
                </span>
              </button>
              {total > 1 && <button type="button" className="echo-calendar-all-day-more" onClick={() => onSelectDay(key)}
                aria-label={`${t("calendarEvents")} · ${fullDate.format(date)}`}><bdi dir="ltr">+{total - 1}</bdi></button>}
            </div>
          );
        })}
      </div>
      <span className="sr-only" id="echo-calendar-slot-keys">{t("calendarSlotKeys")}</span>
      <div className="echo-calendar-timeline-body" ref={body} data-dense={hours.length > 16 || undefined}>
        <div className="echo-calendar-timeline-hours" aria-hidden="true">
          {hours.map(hour => <span key={hour}>{time.format(new Date(2024, 0, 15, hour))}</span>)}
        </div>
        {dates.map(({ date, events }) => {
          const key = calendarDateKey(date);
          const firstValidHour = hours.find(hour => hourDate(date, hour).getHours() === hour);
          return (
            <div key={key} className="echo-calendar-timeline-column" data-calendar-day={key} data-selected={key === selectedDay || undefined} data-today={key === todayKey || undefined} data-weekend={nonWorkingDays.includes(date.getDay()) || undefined}>
              <div className="echo-calendar-timeline-slots"
                onPointerDown={event => startDrag(event, date)} onPointerMove={moveDrag}
                onPointerUp={finishDrag} onPointerCancel={event => finishDrag(event, true)}
                onLostPointerCapture={event => finishDrag(event, true)}>
                {hours.map(hour => {
                  const start = hourDate(date, hour);
                  const label = time.format(start);
                  const exists = start.getHours() === hour;
                  return (
                    <button key={hour} type="button" disabled={!exists} tabIndex={hour === firstValidHour ? 0 : -1}
                      aria-describedby={hour === firstValidHour ? "echo-calendar-slot-keys" : undefined}
                      aria-label={`${t("calendarCreateEvent")} · ${fullDate.format(date)} · ${label}`}
                      onClick={event => {
                        if (event.detail && swallowClick.current) {
                          swallowClick.current = false;
                          return;
                        }
                        onCreate(start);
                      }}
                      onKeyDown={event => {
                        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                        event.preventDefault();
                        const step = event.key === "ArrowDown" ? 1 : -1;
                        let next = step > 0 ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
                        while (next instanceof HTMLButtonElement && next.disabled) {
                          next = step > 0 ? next.nextElementSibling : next.previousElementSibling;
                        }
                        if (next instanceof HTMLButtonElement) next.focus();
                      }}><PlusIcon size={14} aria-hidden="true" /></button>
                  );
                })}
              </div>
              {events.map(({ meeting, from, to, lane, lanes }) => {
                const style = { insetBlockStart: position(from), blockSize: `${(to - from) / span * 100}%`, insetInlineStart: `${lane / lanes * 100}%`, inlineSize: `${100 / lanes}%` };
                const label = time.formatRange(new Date(meeting.startsAt), new Date(meeting.endsAt));
                if ("busy" in meeting) {
                  return <div key={meeting.id} className="echo-calendar-timeline-meeting echo-calendar-timeline-busy" style={{ ...style, "--calendar-person-tint": meeting.color } as CSSProperties}>
                    <strong dir="auto">{meeting.person}</strong><span>{t("calendarBusy")} · {label}</span>
                  </div>;
                }
                const status = meeting.guests.find(guest => guest.userId === userId)?.status;
                const canMove = meeting.organizerId === userId && calendarDateKey(new Date(meeting.startsAt)) === key;
                const canResize = meeting.organizerId === userId && new Date(meeting.endsAt) <= dateAt(date, 1440);
                return (
                  <button key={meeting.id} type="button" className="echo-calendar-timeline-meeting" data-status={status} data-visibility={meeting.visibility} data-kind={meeting.kind}
                    aria-label={[meeting.title, fullDate.format(date), label, meeting.room, status && t(calendarStatusLabels[status])].filter(Boolean).join(" · ")}
                    style={{ ...style, "--calendar-owner-color": meeting.calendarColor } as CSSProperties} data-draggable={canMove || undefined}
                    onPointerDown={event => startMeetingDrag(event, meeting, date)}
                    onPointerMove={moveMeetingDrag} onPointerUp={finishMeetingDrag}
                    onPointerCancel={event => finishMeetingDrag(event, true)}
                    onLostPointerCapture={event => finishMeetingDrag(event, true)}
                    onClick={event => {
                      if (event.detail && swallowMeetingClick.current) return;
                      onOpen(meeting);
                    }}>
                    <strong dir="auto">{meeting.title}</strong><span>{label}{meeting.room && <> · <bdi>{meeting.room}</bdi></>}</span>
                    {canResize && <span aria-hidden="true" className="echo-calendar-resize-handle" />}
                  </button>
                );
              })}
              {selection?.day === key && <div className="echo-calendar-drag-selection" aria-hidden="true"
                style={{ insetBlockStart: position(selection.from), blockSize: `${(selection.to - selection.from) / span * 100}%` }}>
                {selection.title && <bdi>{selection.title} · </bdi>}
                {time.formatRange(dateAt(date, selection.from), dateAt(date, selection.to))}
              </div>}
              {key === todayKey && now >= first * 60 && now < last * 60 &&
                <span className="echo-calendar-timeline-now" style={{ insetBlockStart: position(now) }} aria-hidden="true" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}
