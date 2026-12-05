import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlarmClock, ArrowUpRight, Check, ChevronDown, X } from "lucide-react";
import { api } from "../api.js";
import { getSocket } from "../socket.js";
import { useI18n } from "../lib/i18n.js";
import { reminderPreview } from "../lib/reminderPreview.js";
import { showNotification } from "../lib/notify.js";
import { localDateTime, reminderTime } from "../lib/reminderTimes.js";
import { formatDateTime } from "../lib/time.js";
import { FeedLayout } from "./FeedLayout.js";
import Modal, { ModalActions } from "./Modal.js";

const RemindersContext = createContext(null);
const ReminderActionsContext = createContext(null);
export const useReminderActions = () => useContext(ReminderActionsContext);
export const useReminders = () => useContext(RemindersContext);

// Mounted only for an authenticated workspace. Fetch on reconnect and poll in
// the background so reminders also work when the socket transport is unavailable.
export function RemindersProvider({ user, onJump, children }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => ["reminders", user.id], [user.id]);
  const { data, error: loadError, isPending, refetch } = useQuery({
    queryKey, queryFn: async () => ({ ...(await api.getReminders()), receivedAt: performance.now() }), refetchInterval: 15_000,
    refetchIntervalInBackground: true, refetchOnWindowFocus: true,
  });
  const [dialog, setDialog] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [showReminderQueue, setShowReminderQueue] = useState(false);
  const [notice, setNotice] = useState(null);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const claiming = useRef(new Set());
  const pendingStorageKey = `echo.reminder-claims.v1.${user.id}`;
  const [pendingClaims] = useState(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(pendingStorageKey) || "[]");
      return new Map(stored.filter(entry => Array.isArray(entry) && entry.length === 2 && entry.every(value => typeof value === "string")));
    } catch { return new Map(); }
  });
  function persistPendingClaims() {
    try { sessionStorage.setItem(pendingStorageKey, JSON.stringify([...pendingClaims])); } catch { /* Storage can be unavailable. */ }
  }
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const onJumpRef = useRef(onJump);
  onJumpRef.current = onJump;
  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey }), [queryClient, queryKey]);
  const items = data?.items || [];
  const itemsRef = useRef(items);
  itemsRef.current = items;
  // Message rows only subscribe to this stable action, so polling and toast
  // updates do not rerender every message in the conversation.
  const schedule = useCallback(message => {
    const existing = itemsRef.current.find(item => item.message?.id === message.id);
    setDialog(existing ? { item: existing } : { message });
  }, []);
  const reminderActions = useMemo(() => ({ schedule }), [schedule]);
  const serverNow = data?.now ? new Date(data.now).getTime() : 0;
  const due = items.filter(item => new Date(item.dueAt).getTime() <= serverNow);
  // Use the server's instant plus monotonic elapsed time. An incorrect device
  // clock must not turn “in 30 minutes” into a reminder years in the future.
  const currentTime = () => new Date(data?.now
    ? serverNow + Math.max(0, performance.now() - data.receivedAt)
    : Date.now());

  useEffect(() => {
    const socket = getSocket();
    const updateMessage = payload => {
      if (!itemsRef.current.some(item => item.message?.id === payload.id || item.message?.threadId === payload.id)) return;
      queryClient.setQueryData(queryKey, previous => previous && ({ ...previous, items: previous.items.map(item =>
        item.message?.id === payload.id ? { ...item, message: { ...item.message, ...payload } } : item
      ) }));
      refresh();
    };
    const removeSource = ({ id, channelId }) => {
      const matches = message => message && (id
        ? message.id === id || message.threadId === id
        : message.channelId === channelId && message.channelType !== "public");
      if (!itemsRef.current.some(item => matches(item.message))) return;
      // Scrub revoked/deleted content immediately, including an in-flight
      // claim's source; the authoritative refresh follows.
      const scrub = item => matches(item.message) ? { ...item, message: null } : item;
      itemsRef.current = itemsRef.current.map(scrub);
      queryClient.setQueryData(queryKey, previous => previous && ({ ...previous, items: previous.items.map(scrub) }));
      setAlerts(previous => previous.map(scrub));
      refresh();
    };
    const channelChanged = () => { if (itemsRef.current.length) refresh(); };
    socket.on("reminders:changed", refresh);
    socket.on("connect", refresh);
    socket.on("message:update", updateMessage);
    socket.on("message:deleted", removeSource);
    socket.on("channel:removed", removeSource);
    socket.on("channel:update", channelChanged);
    return () => {
      socket.off("reminders:changed", refresh); socket.off("connect", refresh);
      socket.off("message:update", updateMessage); socket.off("message:deleted", removeSource);
      socket.off("channel:removed", removeSource); socket.off("channel:update", channelChanged);
    };
  }, [refresh]);

  useEffect(() => {
    if (!data) return;
    const activeKeys = new Set((data?.items || []).map(item => `${item.id}:${item.dueAt}`));
    for (const key of pendingClaims.keys()) if (!activeKeys.has(key)) pendingClaims.delete(key);
    persistPendingClaims();
    for (const item of data?.items || []) {
      const key = `${item.id}:${item.dueAt}`;
      if ((item.notifiedAt && !pendingClaims.has(key)) || new Date(item.dueAt).getTime() > new Date(data.now).getTime()) continue;
      if (claiming.current.has(key)) continue;
      claiming.current.add(key);
      const claimId = pendingClaims.get(key) || Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
      pendingClaims.set(key, claimId);
      persistPendingClaims();
      api.claimReminder(item.id, item.dueAt, claimId).then(({ claimed }) => {
        if (!mounted.current) return;
        pendingClaims.delete(key);
        persistPendingClaims();
        if (!claimed) return;
        const current = itemsRef.current.find(candidate => candidate.id === item.id && candidate.dueAt === item.dueAt);
        if (!current) return; // A delayed response must not revive an old schedule.
        setAlerts(previous => [...previous.filter(alert => alert.id !== current.id), current]
          .sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.id.localeCompare(b.id)));
        if (document.visibilityState !== "visible" || !document.hasFocus()) {
          showNotification(t("messageReminderTitle"), {
            body: current.message ? reminderPreview(current.message.body) || t("reminderAttachment") : t("reminderUnavailable"),
            tag: `reminder-${item.id}`,
            onClick: () => current.message && onJumpRef.current(current.message),
          });
        }
      }).catch(() => {}).finally(() => { claiming.current.delete(key); });
    }
  }, [data, t]);

  // A snooze/done action in another tab also removes stale alert cards here.
  useEffect(() => {
    if (!data) return;
    setAlerts(previous => previous.map(alert => data.items.find(item => item.id === alert.id && item.dueAt === alert.dueAt)).filter(Boolean));
  }, [data]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 10_000);
    return () => clearTimeout(timer);
  }, [notice]);

  // Calendar and message reminders are separate queues. Keep both visible when
  // they arrive together by reserving the measured message-alert height above
  // the calendar reminder stack.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const syncOffset = () => {
      const messageAlert = document.querySelector(".reminder-alert-stack");
      root.style.setProperty("--echo-message-reminder-offset", messageAlert
        ? `${messageAlert.getBoundingClientRect().height + 12}px`
        : "0px");
    };
    syncOffset();
    const messageAlert = document.querySelector(".reminder-alert-stack");
    const observer = messageAlert ? new ResizeObserver(syncOffset) : null;
    if (messageAlert) observer?.observe(messageAlert);
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--echo-message-reminder-offset");
    };
  }, [alerts.length, alerts[0]?.id, showReminderQueue]);

  async function remove(item) {
    setBusy(true); setActionError("");
    try {
      await api.removeReminder(item.id);
      setAlerts(previous => previous.filter(alert => alert.id !== item.id));
      await refresh();
    } catch (error) { setActionError(error.message); }
    finally { setBusy(false); }
  }
  async function save(dueAt) {
    if (dialog.item) await api.snoozeReminder(dialog.item.id, dueAt);
    else {
      const { reminder } = await api.setReminder(dialog.message.id, dueAt);
      setNotice({ reminder });
    }
    setAlerts(previous => previous.filter(alert => alert.id !== dialog.item?.id));
    setDialog(null);
    await refresh();
  }
  async function undo() {
    setBusy(true); setActionError("");
    try {
      await api.removeReminder(notice.reminder.id, notice.reminder.dueAt);
      setNotice(null); await refresh();
    } catch (error) {
      if (error.status === 409 || error.status === 404) { setNotice(null); await refresh(); }
      setActionError(error.message);
    }
    finally { setBusy(false); }
  }
  const context = { items, dueCount: due.length, serverNow, loading: isPending, loadError, refetch, busy, remove,
    schedule, snooze: item => setDialog({ item }), onJump };
  const alert = alerts[0];
  return <RemindersContext.Provider value={context}><ReminderActionsContext.Provider value={reminderActions}>
    {children}
    {dialog && <ReminderDialog key={dialog.item?.id || dialog.message.id} snoozing={!!dialog.item} now={currentTime} clockReady={!!data?.now} loadError={loadError} onRetry={refetch} onSave={save} onClose={() => setDialog(null)} />}
    {alert && <aside className="reminder-alert-stack" aria-label={t("messageReminderTitle")} data-testid="reminder-alert">
      <div className="reminder-alert">
        <span className="reminder-alert-icon"><AlarmClock size={24} aria-hidden="true" /></span>
        <div className="reminder-alert-content">
          <span className="reminder-alert-kicker">{t("messageReminderTitle")}</span>
          <p role="status">{alert.message ? <><span className="reminder-alert-context">{`${alert.message.channelType === "dm" ? "" : "#"}${alert.message.channelName}`}</span><span className="reminder-alert-preview" dir="auto">{reminderPreview(alert.message.body) || t("reminderAttachment")}</span></> : t("reminderUnavailable")}</p>
          {alert.message && <button type="button" className="reminder-alert-open" onClick={() => { onJump(alert.message); setAlerts(previous => previous.slice(1)); }}>
            {t("openReminderMessage")}<ArrowUpRight size={14} aria-hidden="true" />
          </button>}
        </div>
        <button className="icon-button reminder-alert-dismiss" type="button" aria-label={t("dismissReminderAlert")} onClick={() => setAlerts(previous => previous.slice(1))}><X size={16} strokeWidth={2} aria-hidden="true" /></button>
        <div className="reminder-actions">
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => context.snooze(alert)}>{t("snoozeReminder")}</button>
          <button type="button" className="btn-primary" disabled={busy} onClick={() => remove(alert)}>{t("completeReminder")}</button>
        </div>
      </div>
      {alerts.length > 1 && <div className="calendar-reminder-others reminder-alert-queue">
        <button type="button" className="calendar-reminder-others-toggle" aria-expanded={showReminderQueue} aria-controls="message-reminder-queue"
          aria-label={showReminderQueue ? t("calendarReminderHideOthers") : t(alerts.length === 2 ? "oneMoreReminderDue" : "moreRemindersDue").replace("{count}", String(alerts.length - 1))}
          onClick={() => setShowReminderQueue(open => !open)}>
          <span className="reminder-queue-label"><span className="reminder-queue-count">{alerts.length - 1}</span>{" "}{t(alerts.length === 2 ? "reminderQueueOneMore" : "reminderQueueMore")}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        <div id="message-reminder-queue" className="calendar-reminder-queue" hidden={!showReminderQueue}>
          {alerts.slice(1).map((queued, index) => {
            const preview = queued.message
              ? reminderPreview(queued.message.body) || t("reminderAttachment")
              : t("reminderUnavailable");
            const channel = queued.message
              ? `${queued.message.channelType === "dm" ? "" : "#"}${queued.message.channelName}`
              : t("reminderUnavailableHint");
            return <div className="calendar-reminder-queue-row" key={`${queued.id}:${queued.dueAt}`}>
              <button type="button" className="calendar-reminder-queue-open" onClick={() => {
                if (queued.message) {
                  onJump(queued.message);
                  setAlerts(current => current.filter(item => item.id !== queued.id));
                } else {
                  setAlerts(current => [queued, ...current.filter(item => item.id !== queued.id)]);
                }
              }}>
                <strong dir="auto">{preview}</strong>
                <span dir="auto">{channel} · {t(queued.message ? "openReminderMessage" : "showReminder")}</span>
              </button>
              <button type="button" className="calendar-reminder-queue-close" aria-label={`${t("dismissReminderAlert")}: ${preview}`}
                onClick={() => setAlerts(current => current.filter(item => item.id !== queued.id))}><X size={15} aria-hidden="true" /></button>
            </div>;
          })}
        </div>
      </div>}
    </aside>}
    {notice && <div className="reminder-confirmation" role="status">{t("reminderSetFor").replace("{time}", formatDateTime(notice.reminder.dueAt))}<button type="button" className="btn-secondary" disabled={busy} onClick={undo}>{t("undo")}</button><button type="button" className="icon-button" aria-label={t("close")} onClick={() => setNotice(null)}><X size={16} /></button></div>}
    {actionError && <div className="reminder-confirmation" role="alert">{actionError}<button type="button" className="icon-button" aria-label={t("close")} onClick={() => setActionError("")}><X size={16} /></button></div>}
  </ReminderActionsContext.Provider></RemindersContext.Provider>;
}

function ReminderDialog({ snoozing, now, clockReady, loadError, onRetry, onSave, onClose }) {
  const { t } = useI18n();
  const [custom, setCustom] = useState(() => clockReady ? localDateTime(reminderTime("minutes", now())) : "");
  useEffect(() => {
    if (clockReady) setCustom(previous => previous || localDateTime(reminderTime("minutes", now())));
  }, [clockReady]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(date) {
    if (!Number.isFinite(date.getTime()) || date.getTime() <= now().getTime()) { setError(t("reminderFutureTime")); return; }
    if (!clockReady) return;
    setBusy(true); setError("");
    try { await onSave(date.toISOString()); }
    catch (error) { setError(error.message); setBusy(false); }
  }
  return <Modal title={t(snoozing ? "snoozeReminder" : "remindMe")} onClose={onClose} closeDisabled={busy} testId="reminder-dialog" closeLabel={t("close")}>
    <p className="reminder-help">{t("reminderPrivateHint")}</p>
    {!clockReady && (loadError
      ? <div><p role="alert" className="error">{loadError.message}</p><button type="button" className="btn-secondary" onClick={() => onRetry()}>{t("retryReminders")}</button></div>
      : <p role="status">{t("loading")}</p>)}
    <div className="reminder-presets">{[["minutes", "reminderIn30Minutes"], ["tomorrow", "reminderTomorrow"], ["week", "reminderNextWeek"]].map(([preset, label]) => <button key={preset} type="button" className="btn-secondary" disabled={busy || !clockReady} onClick={() => save(reminderTime(preset, now()))}>{t(label)}</button>)}</div>
    <form onSubmit={event => {
      event.preventDefault();
      const date = new Date(custom);
      if (Number.isFinite(date.getTime()) && localDateTime(date) !== custom) {
        setError(t("reminderInvalidLocalTime"));
        return;
      }
      save(date);
    }}>
      <label className="reminder-date-label">{t("reminderCustomTime")}<input className="settings-input" type="datetime-local" value={custom} onChange={event => setCustom(event.target.value)} required disabled={busy || !clockReady} /></label>
      <p className="reminder-help">{t("reminderLocalTime")}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <ModalActions><button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>{t("cancel")}</button><button type="submit" className="btn-primary" disabled={busy || !clockReady}>{t(busy ? "saving" : "setReminder")}</button></ModalActions>
    </form>
  </Modal>;
}

export default function RemindersFeed() {
  const { t } = useI18n();
  const reminders = useReminders();
  const { items, serverNow, loading, loadError, refetch, busy, onJump, snooze, remove } = reminders;
  return <FeedLayout title={t("reminders")} subtitle={t("reminderPrivateHint")} testId="reminders">
    {loading ? <p role="status">{t("loading")}</p> : loadError ? <div className="empty-state"><p role="alert">{loadError.message}</p><button type="button" className="btn-secondary" onClick={() => refetch()}>{t("retryReminders")}</button></div> : !items.length ? <div className="empty-state"><AlarmClock size={32} aria-hidden="true" /><h3>{t("noReminders")}</h3><p>{t("noRemindersHint")}</p></div> : [true, false].map(isDue => {
      const group = items.filter(item => (new Date(item.dueAt).getTime() <= serverNow) === isDue);
      return group.length ? <section key={String(isDue)} className="reminder-section"><h2>{t(isDue ? "remindersDue" : "remindersUpcoming")} <span>({group.length})</span></h2>{group.map(item => <article className="reminder-item" key={item.id} data-testid="reminder-item">
        <div className="reminder-item-body"><div className="meta"><strong>{item.message ? `${item.message.channelType === "dm" ? "" : "#"}${item.message.channelName}` : t("reminderUnavailable")}</strong><time dateTime={item.dueAt}>{formatDateTime(item.dueAt)}</time></div><p dir="auto">{item.message ? reminderPreview(item.message.body, 500) || t("reminderAttachment") : t("reminderUnavailableHint")}</p></div>
        <div className="reminder-actions">{item.message && <button type="button" className="btn-secondary" onClick={() => onJump(item.message)}>{t("openReminderMessage")}</button>}<button type="button" className="btn-secondary" disabled={busy} onClick={() => snooze(item)}>{t(isDue ? "snoozeReminder" : "rescheduleReminder")}</button><button type="button" className="btn-secondary" disabled={busy} onClick={() => remove(item)}><Check size={16} aria-hidden="true" /> {t(isDue ? "completeReminder" : "cancelReminder")}</button></div>
      </article>)}</section> : null;
    })}
  </FeedLayout>;
}
