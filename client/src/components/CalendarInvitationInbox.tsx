import { useState } from "react";
import { api } from "../api.js";
import { useI18n } from "../lib/i18n.js";
import { formatCalendarEventDate, type CalendarInbox, type CalendarMeeting, type CalendarScope } from "../lib/calendarMeetings.js";
import Modal from "./Modal.js";
import { CheckIcon, CircleHelpIcon, XIcon } from "lucide-react";

const updateLabels = { updated: "calendarEventUpdated", canceled: "calendarEventCanceled", removed: "calendarInviteRemoved" } as const;

export default function CalendarInvitationInbox({ data, loading, error, onRetry, onOpen, onClose, onRespond }: {
  data?: CalendarInbox;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  onOpen: (meeting: CalendarMeeting) => void;
  onClose: () => void;
  onRespond: () => Promise<void>;
}) {
  const { t, language, translateError } = useI18n();
  const [responseScope, setResponseScope] = useState<Record<string, CalendarScope>>({});
  const [respondingId, setRespondingId] = useState("");
  const [responseError, setResponseError] = useState("");
  const [responseErrorId, setResponseErrorId] = useState("");
  const time = new Intl.DateTimeFormat(language, { timeStyle: "short" });
  function when(item: { allDayStart?: string | null; startsAt: string }) {
    const allDay = item.allDayStart;
    const date = new Date(allDay ? `${allDay}T00:00:00` : item.startsAt);
    return <time dateTime={allDay || item.startsAt}><bdi dir="ltr">{formatCalendarEventDate(date)}</bdi> · {allDay ? t("calendarAllDay") : time.format(date)}</time>;
  }

  async function respond(item: CalendarMeeting, status: "accepted" | "tentative" | "declined") {
    setRespondingId(item.id);
    setResponseError("");
    setResponseErrorId("");
    try {
      await api.calendarRsvp(item.id, status, responseScope[item.id] ?? (item.seriesId ? "series" : "occurrence"));
      await onRespond();
    } catch (err) {
      setResponseError(translateError(err.message));
      setResponseErrorId(item.id);
    } finally {
      setRespondingId("");
    }
  }

  return (
    <Modal title={t("calendarInbox")} closeLabel={t("close")} className="echo-calendar-dialog" onClose={onClose}>
      <div className="echo-calendar-form echo-calendar-inbox">
        {loading && <p role="status">{t("loading")}</p>}
        {error && <p role="alert">{t("calendarLoadError")} <button type="button" onClick={onRetry}>{t("calendarRetry")}</button></p>}
        {data && <>
          <h3>{t("calendarPending")}</h3>
          {!data.pending.length && <p>{t("calendarInboxNone")}</p>}
          <ul>
            {data.pending.map(item => (
              <li key={item.id} className="echo-calendar-invitation-item" aria-busy={respondingId === item.id}>
                <button type="button" className="echo-calendar-invitation-open" onClick={() => onOpen(item)}>
                  <strong dir="auto">{item.title}</strong>
                  <span>{when(item)}{item.pendingCount > 1 && <> · {t("calendarOccurrences").replace("{count}", String(item.pendingCount))}</>}</span>
                </button>
                {item.seriesId && <label className="echo-calendar-invitation-scope">{t("calendarRsvpScope")}
                  <select aria-label={`${t("calendarRsvpScope")}: ${item.title}`} value={responseScope[item.id] ?? "series"} disabled={respondingId === item.id}
                    onChange={event => setResponseScope(current => ({ ...current, [item.id]: event.target.value as CalendarScope }))}>
                    <option value="occurrence">{t("calendarThisOccurrence")}</option>
                    <option value="following">{t("calendarThisAndFollowing")}</option>
                    <option value="series">{t("calendarEntireSeries")}</option>
                  </select>
                </label>}
                {item.seriesId && item.pendingCount > 1 && <span className="echo-calendar-invitation-series-note">
                  {t("calendarRespondToOccurrences").replace("{count}", String(item.pendingCount))}
                </span>}
                <div className="echo-calendar-invitation-actions" aria-label={t("calendarInvitationActions")}>
                  <button type="button" className="echo-calendar-invitation-accept" disabled={!!respondingId}
                    onClick={() => void respond(item, "accepted")}>
                    <CheckIcon size={15} aria-hidden="true" />{t("calendarAccept")}
                  </button>
                  <button type="button" className="echo-calendar-invitation-maybe" disabled={!!respondingId}
                    onClick={() => void respond(item, "tentative")}>
                    <CircleHelpIcon size={15} aria-hidden="true" />{t("calendarMaybe")}
                  </button>
                  <button type="button" className="echo-calendar-invitation-decline" disabled={!!respondingId}
                    onClick={() => void respond(item, "declined")}>
                    <XIcon size={15} aria-hidden="true" />{t("calendarDecline")}
                  </button>
                </div>
                {responseError && responseErrorId === item.id && <p className="echo-calendar-invitation-error" role="alert">{responseError}</p>}
              </li>
            ))}
          </ul>
          {data.updates.length > 0 && <>
            <h3>{t("calendarInboxUpdates")}</h3>
            <ul>
              {data.updates.map(item => {
                const detail = <><strong dir="auto">{item.title}</strong><span>{t(updateLabels[item.kind])} · {when(item)}</span></>;
                return <li key={item.id}>{item.meeting
                  ? <button type="button" onClick={() => onOpen(item.meeting!)}>{detail}</button>
                  : <div>{detail}</div>}</li>;
              })}
            </ul>
          </>}
        </>}
      </div>
    </Modal>
  );
}
