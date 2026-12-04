import { useRef } from "react";
import FullCalendar, { type CalendarRef, type EventDropInfo, type EventInput, type EventResizeDoneInfo } from "@fullcalendar/react";
import interaction from "@fullcalendar/react/interaction";
import timeGrid from "@fullcalendar/react/timegrid";
import monarch from "@fullcalendar/react/themes/monarch";
import hebrew from "@fullcalendar/react/locales/he";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/monarch/theme.css";
import "@fullcalendar/react/themes/monarch/palettes/blue.css";
import { useI18n } from "../lib/i18n.js";
import { calendarDateKey, calendarDay, calendarFirstWorkingDay, type CalendarMeeting } from "../lib/calendarMeetings.js";
import { meetingMinutes } from "../lib/calendarTimeline.js";
import { type CalendarTimelineProps } from "./CalendarTimeline.js";
import "./CalendarFullWeek.css";

const plugins = [monarch, timeGrid, interaction];

export default function CalendarFullWeek({ days, nonWorkingDays, selectedDay, userId, onSelectDay, onCreate, onOpen, onReschedule }: CalendarTimelineProps & {
  onReschedule: (meeting: CalendarMeeting, start: Date, end: Date) => Promise<boolean>;
}) {
  const { t, language } = useI18n();
  const calendar = useRef<CalendarRef>(null);
  const weekday = new Intl.DateTimeFormat(language, { weekday: "short" });
  const events = new Map<string, EventInput>();
  let firstHour = 8;
  let lastHour = 20;

  function addMeeting(meeting: CalendarMeeting) {
    if (events.has(meeting.id)) return;
    const editable = meeting.organizerId === userId && !meeting.allDayStart;
    const appearance = meeting.kind === "outOfOffice" ? "out-of-office"
      : meeting.kind === "focus" ? "focus" : meeting.visibility === "workspace" ? "workspace" : "meeting";
    const status = meeting.guests.find(guest => guest.userId === userId)?.status;
    events.set(meeting.id, {
      id: meeting.id, title: meeting.title, start: meeting.allDayStart || meeting.startsAt, end: meeting.allDayEnd || meeting.endsAt,
      allDay: Boolean(meeting.allDayStart), editable, className: `echo-full-week-owned echo-full-week-${appearance} echo-full-week-${status ?? "confirmed"}`,
      color: meeting.calendarColor ?? "var(--accent)",
      extendedProps: { meeting },
    });
  }

  for (const day of days) {
    const date = calendarDateKey(day.date);
    for (const celebration of day.celebrations) {
      events.set(celebration.id, {
        id: celebration.id, title: celebration.name, start: date, end: calendarDateKey(calendarDay(day.date, 1)),
        allDay: true, editable: false, className: `echo-full-week-${celebration.kind}`,
      });
    }
    day.allDayEvents.forEach(addMeeting);
    for (const entry of day.meetings) {
      const { from, to } = meetingMinutes(entry, day.date);
      firstHour = Math.min(firstHour, Math.floor(from / 60));
      lastHour = Math.max(lastHour, Math.ceil(to / 60));
      if ("busy" in entry) {
        if (!events.has(entry.id)) events.set(entry.id, {
          id: entry.id, title: entry.person, start: entry.startsAt, end: entry.endsAt,
          editable: false, className: "echo-full-week-busy", color: entry.color,
          extendedProps: { busy: true },
        });
      } else addMeeting(entry);
    }
  }

  async function saveTime(change: EventDropInfo | EventResizeDoneInfo) {
    const { event, revert } = change;
    const meeting: CalendarMeeting | undefined = event.extendedProps.meeting;
    if (!meeting || event.allDay || !event.start || !event.end || !await onReschedule(meeting, event.start, event.end)) {
      revert();
    }
  }

  return (
    <div className="echo-calendar-month echo-full-week" aria-label={t("calendarWeek")}>
      <FullCalendar
        ref={calendar}
        plugins={plugins}
        initialView="timeGridWeek"
        initialDate={calendarDateKey(days[0].date)}
        firstDay={calendarFirstWorkingDay(nonWorkingDays)}
        locale={language === "he" ? hebrew : "en"}
        direction={language === "he" ? "rtl" : "ltr"}
        headerToolbar={false}
        height="100%"
        expandRows
        nowIndicator
        allDayText={t("calendarAllDay")}
        allDaySlot
        dayMaxEvents={2}
        slotMinTime={`${firstHour}:00:00`}
        slotMaxTime={`${lastHour}:00:00`}
        scrollTime={`${firstHour}:00:00`}
        slotMinHeight={1}
        dragScroll={false}
        slotDuration="01:00:00"
        slotHeaderInterval="01:00:00"
        slotHeaderClass="echo-full-week-hour"
        slotHeaderInnerClass={({ date }) => `echo-full-week-hour-label${date.getHours() % 2 ? " echo-full-week-hour-secondary" : ""}`}
        slotLaneClass="echo-full-week-slot"
        snapDuration="00:15:00"
        slotEventOverlap={false}
        eventMaxStack={2}
        eventMinHeight={14}
        moreLinkClick="popover"
        columnEventClass="echo-full-week-timed"
        columnEventInnerClass="echo-full-week-timed-inner"
        selectable
        selectMinDistance={6}
        selectLongPressDelay={400}
        eventLongPressDelay={400}
        eventInteractive
        forceEventDuration
        events={[...events.values()]}
        eventAllow={range => !range.allDay}
        eventDrop={saveTime}
        eventResize={saveTime}
        navLinks
        navLinkDayClick={date => onSelectDay(calendarDateKey(date))}
        dayHeaderContent={({ date, isToday }) => {
          const key = calendarDateKey(date);
          return <span className="echo-full-week-date"
            data-today={isToday || undefined} data-selected={key === selectedDay || undefined} data-weekend={nonWorkingDays.includes(date.getDay()) || undefined}>
            <span>{weekday.format(date)}</span><strong>{date.getDate()}</strong>
            {nonWorkingDays.includes(date.getDay()) && <small>{t("calendarNonWorkingDay")}</small>}
          </span>;
        }}
        eventContent={({ event, timeText }) => {
          const meeting: CalendarMeeting | undefined = event.extendedProps.meeting;
          const details = [
            event.extendedProps.busy && t("calendarBusy"),
            timeText,
            meeting?.room,
          ].filter(Boolean).join(" · ");
          return <span className="echo-full-week-event-copy">
            <bdi>{event.title}</bdi>
            {details && <small>{details}</small>}
          </span>;
        }}
        eventClick={({ event }) => {
          if (event.extendedProps.meeting) onOpen(event.extendedProps.meeting);
          else if (event.allDay && event.start) onSelectDay(calendarDateKey(event.start));
        }}
        dateClick={({ date, allDay }) => {
          if (allDay) onSelectDay(calendarDateKey(date));
          else onCreate(date);
        }}
        select={({ start, end, allDay }) => {
          calendar.current?.getApi().unselect();
          if (allDay) onSelectDay(calendarDateKey(start));
          else onCreate(start, end);
        }}
      />
    </div>
  );
}
