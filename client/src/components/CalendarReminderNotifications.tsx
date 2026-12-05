import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { BellIcon, ChevronDownIcon, XIcon } from "lucide-react";
import { api } from "../api.js";
import { useI18n } from "../lib/i18n.js";
import { showNotification } from "../lib/notify.js";
import { queryKeys } from "../lib/queryClient.js";
import { readJson, writeJson } from "../lib/storage.js";

type Reminder = { id: string; title: string; room?: string; startsAt: string };

function minutesUntil(startsAt: string) {
  return Math.max(1, Math.ceil((Date.parse(startsAt) - Date.now()) / 60_000));
}

export default function CalendarReminderNotifications({ userId }: { userId: string }) {
  const { t, language } = useI18n();
  const navigate = useNavigate();
  const [alerts, setAlerts] = useState<Reminder[]>([]);
  const [showAll, setShowAll] = useState(false);
  const { data: settings } = useQuery({ queryKey: queryKeys.notificationSettings, queryFn: api.getNotificationSettings });
  const enabled = settings?.calendarReminders === true;
  const { data } = useQuery<{ events: Reminder[] }>({
    queryKey: ["calendar-reminders", userId],
    queryFn: ({ signal }) => api.calendarReminders(signal),
    enabled,
    refetchInterval: 15_000,
    refetchIntervalInBackground: true,
    gcTime: 0,
  });
  const reminderMessage = (event: Reminder) => {
    const minutes = minutesUntil(event.startsAt);
    return t(minutes === 1 ? "calendarReminderStartsInOne" : "calendarReminderStartsIn")
      .replace("{minutes}", String(minutes));
  };

  useEffect(() => {
    if (!enabled) {
      setAlerts([]);
      writeJson(`echo.calendar.reminders.${userId}`, {});
      return;
    }
    if (!data) return;
    const storageKey = `echo.calendar.reminders.${userId}`;
    const nativeStorageKey = `echo.calendar.native-reminders.${userId}`;
    const now = Date.now();
    const seen = new Map<string, number>(Object.entries(readJson(storageKey, {})));
    const nativeSeen = new Map<string, number>(Object.entries(readJson(nativeStorageKey, {})));
    for (const [key, startsAt] of seen) {
      if (startsAt <= now) seen.delete(key);
    }
    for (const [key, startsAt] of nativeSeen) {
      if (startsAt <= now) nativeSeen.delete(key);
    }
    const currentStarts = new Map(data.events.map(event => [event.id, event.startsAt]));
    const currentEvents = new Map(data.events.map(event => [event.id, event]));
    const incoming = data.events.filter(event => {
      const startsAt = Date.parse(event.startsAt);
      const key = `${event.id}:${event.startsAt}`;
      if (startsAt <= now || seen.has(key)) return false;
      seen.set(key, startsAt);
      return true;
    });
    writeJson(storageKey, Object.fromEntries(seen));
    const nativeIncoming = incoming.filter(event => {
      const key = `${event.id}:${event.startsAt}`;
      if (nativeSeen.has(key)) return false;
      nativeSeen.set(key, Date.parse(event.startsAt));
      return true;
    });
    writeJson(nativeStorageKey, Object.fromEntries(nativeSeen));
    setAlerts(current => [...current
      .filter(event => Date.parse(event.startsAt) > now && currentStarts.get(event.id) === event.startsAt)
      .map(event => currentEvents.get(event.id) ?? event), ...incoming]
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)));
    const time = new Intl.DateTimeFormat(language, { timeStyle: "short" });
    if (nativeIncoming.length) {
      const event = [...nativeIncoming].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
      const more = nativeIncoming.length - 1;
      showNotification(`${event.title} ${reminderMessage(event)}`, {
        body: [time.format(new Date(event.startsAt)), event.room,
          more > 0 ? t(more === 1 ? "oneMoreReminderDue" : "moreRemindersDue").replace("{count}", String(more)) : ""].filter(Boolean).join(" · "),
        tag: `calendar:${userId}:${event.id}:${event.startsAt}`,
        onClick: () => navigate("/calendar"),
      });
    }
  }, [data, enabled, language, navigate, t, userId]);

  if (!enabled || !alerts.length) return null;
  const [next, ...queued] = alerts;
  const time = new Intl.DateTimeFormat(language, { timeStyle: "short" });
  const dismiss = (id: string) => setAlerts(current => current.filter(item => item.id !== id));
  const openCalendar = (id: string) => { navigate(`/calendar?event=${encodeURIComponent(id)}`); dismiss(id); };
  return <aside className="calendar-reminder-alerts" aria-label={t("calendarReminders")}>
    <div className="calendar-reminder-alert" key={next.id}>
      <span className="calendar-reminder-alert-icon"><BellIcon size={24} aria-hidden="true" /></span>
      <div className="calendar-reminder-alert-content" role="alert">
        <span className="calendar-reminder-alert-kicker">{t("calendarReminderTitle")}</span>
          <strong dir="auto" aria-label={next.title}>{next.title}</strong>
        <span className="calendar-reminder-alert-countdown">{reminderMessage(next)}</span>
        <span className="calendar-reminder-alert-time"><time dateTime={next.startsAt}>{time.format(new Date(next.startsAt))}</time>
          {next.room && <> · <bdi>{next.room}</bdi></>}</span>
      </div>
      <button type="button" className="calendar-reminder-alert-close" aria-label={t("close")} onClick={() => dismiss(next.id)}>
        <XIcon size={16} aria-hidden="true" />
      </button>
      <button type="button" className="btn-primary calendar-reminder-alert-open" onClick={() => openCalendar(next.id)}>{t("calendarViewCalendar")}</button>
    </div>
    {queued.length > 0 && <div className="calendar-reminder-others">
      <button type="button" className="calendar-reminder-others-toggle" aria-expanded={showAll} aria-controls="calendar-reminder-queue"
        onClick={() => setShowAll(open => !open)}>
        {showAll ? t("calendarReminderHideOthers") : <span className="reminder-queue-label" aria-label={t(queued.length === 1 ? "oneMoreReminderDue" : "moreRemindersDue").replace("{count}", String(queued.length))}>
          <span className="reminder-queue-count">{queued.length}</span>{" "}{t(queued.length === 1 ? "reminderQueueOneMore" : "reminderQueueMore")}
        </span>}
        <ChevronDownIcon size={16} aria-hidden="true" />
      </button>
      <div id="calendar-reminder-queue" className="calendar-reminder-queue" hidden={!showAll}>
        {queued.map(event => <div className="calendar-reminder-queue-row" key={event.id}>
          <button type="button" className="calendar-reminder-queue-open" onClick={() => openCalendar(event.id)}>
            <strong dir="auto">{event.title}</strong>
            <span>{reminderMessage(event)} · {time.format(new Date(event.startsAt))}</span>
          </button>
          <button type="button" className="calendar-reminder-queue-close" aria-label={`${t("close")} · ${event.title}`}
            onClick={() => dismiss(event.id)}><XIcon size={15} aria-hidden="true" /></button>
        </div>)}
      </div>
    </div>}
  </aside>;
}
