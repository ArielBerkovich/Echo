import { useI18n } from "../lib/i18n.js";
import { calendarStatusLabels, type CalendarMeeting } from "../lib/calendarMeetings.js";

const statuses = ["accepted", "tentative", "declined", "pending"] as const;

export default function CalendarAttendance({ guests, name, onRemove }: {
  guests: CalendarMeeting["guests"];
  name: (id: string) => string;
  onRemove?: (id: string) => void;
}) {
  const { t } = useI18n();
  if (!guests.length) return null;
  return (
    <div className="echo-calendar-attendance">
      {statuses.map(status => {
        const members = guests.filter(guest => guest.status === status);
        if (!members.length) return null;
        return (
          <section key={status}>
            <h3><span className="echo-calendar-rsvp" data-status={status}>{t(calendarStatusLabels[status])} · {members.length}</span></h3>
            <ul className="echo-calendar-guest-list">
              {members.map(({ userId }) => (
                <li key={userId}>
                  <bdi>{name(userId)}</bdi>
                  {onRemove && <button type="button" aria-label={`${t("calendarRemoveGuest")} · ${name(userId)}`}
                    onClick={() => onRemove(userId)}>{t("calendarRemoveGuest")}</button>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
