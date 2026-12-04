import { useQuery } from "@tanstack/react-query";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { AlignLeftIcon, CalendarDaysIcon, Settings2Icon, SunIcon, UsersIcon } from "lucide-react";
import { useI18n } from "../lib/i18n.js";
import { api } from "../api.js";
import { calendarDateKey, calendarDateTime, calendarDay, calendarKindLabels, calendarRepeatLabels, defaultMeetingStart, formatCalendarEventDate, isCalendarMember, type BusyBlock, type CalendarMeeting, type CalendarPerson, type CalendarVisibility, type CalendarKind, type CalendarFrequency, type CalendarScope } from "../lib/calendarMeetings.js";
import CalendarAvailability from "./CalendarAvailability.js";
import CalendarAttendance from "./CalendarAttendance.js";
import Modal, { ModalActions } from "./Modal.js";

const rsvpActions = [
  ["accepted", "calendarAccept"],
  ["tentative", "calendarMaybe"],
  ["declined", "calendarDecline"],
] as const;

const eventTabs = {
  details: { label: "calendarEventDetails", icon: CalendarDaysIcon },
  guests: { label: "calendarGuests", icon: UsersIcon },
  options: { label: "calendarEventOptions", icon: Settings2Icon },
  notes: { label: "description", icon: AlignLeftIcon },
} as const;

type EventTab = keyof typeof eventTabs;

export default function CalendarMeetingDialog({ meeting, nonWorkingDays, date, exactStart = false, initialEnd, inviteId, userId, users, onClose, onChanged, onSuccess }: {
  meeting?: CalendarMeeting;
  nonWorkingDays: number[];
  date: Date;
  exactStart?: boolean;
  initialEnd?: Date;
  inviteId?: string | null;
  userId: string;
  users: CalendarPerson[];
  onClose: () => void;
  onChanged: () => void;
  onSuccess: (message: string) => void;
}) {
  const { t, language, translateError } = useI18n();
  const previousFocus = useRef(document.activeElement);
  const titleInput = useRef<HTMLInputElement>(null);
  const canEdit = Boolean(meeting && meeting.organizerId === userId);
  const [editing, setEditing] = useState(!meeting);
  const organizer = !meeting || (canEdit && editing);
  const [defaultStart] = useState(() => exactStart ? date : defaultMeetingStart(date));
  const [title, setTitle] = useState(meeting?.title ?? "");
  const [visibility, setVisibility] = useState<CalendarVisibility>(meeting?.visibility ?? "private");
  const [description, setDescription] = useState(meeting?.description ?? "");
  const [startsAt, setStartsAt] = useState(() => calendarDateTime(meeting ? new Date(meeting.startsAt) : defaultStart));
  const [endsAt, setEndsAt] = useState(() => calendarDateTime(meeting ? new Date(meeting.endsAt) : initialEnd ?? new Date(defaultStart.getTime() + 3_600_000)));
  const [kind, setKind] = useState<CalendarKind>(meeting?.kind ?? "event");
  const [room, setRoom] = useState(meeting?.room ?? "");
  const [allDay, setAllDay] = useState(Boolean(meeting?.allDayStart));
  const [dayStart, setDayStart] = useState(() => meeting?.allDayStart ?? calendarDateKey(defaultStart));
  const [dayEnd, setDayEnd] = useState(() => meeting?.allDayEnd
    ? calendarDateKey(calendarDay(new Date(`${meeting.allDayEnd}T00:00:00`), -1))
    : calendarDateKey(defaultStart));
  const [frequency, setFrequency] = useState<CalendarFrequency | "">("");
  const [repeatEndMode, setRepeatEndMode] = useState<"count" | "date">("count");
  const [repeatEndDate, setRepeatEndDate] = useState("");
  const [repeatCount, setRepeatCount] = useState("12");
  const [scope, setScope] = useState<CalendarScope>("occurrence");
  const [guestIds, setGuestIds] = useState(() => meeting?.guests.map(guest => guest.userId) ?? (inviteId ? [inviteId] : []));
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<Record<string, BusyBlock[]> | null>(null);
  const [tab, setTab] = useState<EventTab>("details");
  const tabList = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [error, setError] = useState("");
  const people = new Map(users.map(person => [person.id, person]));
  const name = (id: string) => id === userId ? t("you") : people.get(id)?.displayName || t("calendarUnknownGuest");
  const find = search.trim().toLocaleLowerCase();
  const matches = find ? users.filter(person => person.id !== userId && isCalendarMember(person) && !guestIds.includes(person.id) &&
    `${person.displayName} ${person.username}`.toLocaleLowerCase().includes(find)).slice(0, 8) : [];
  const time = new Intl.DateTimeFormat(language, { timeStyle: "short" });
  const dateTime = (instant: string, showDate = true) => {
    const value = new Date(instant);
    return <time dateTime={instant}>{showDate && <><bdi dir="ltr">{formatCalendarEventDate(value)}</bdi> · </>}{time.format(value)}</time>;
  };
  const fieldDate = (value: string) => value && Number.isFinite(Date.parse(value))
    ? <time className="echo-calendar-field-date" dateTime={value.slice(0, 10)} dir="ltr">{formatCalendarEventDate(new Date(`${value.slice(0, 10)}T00:00:00`))}</time>
    : null;
  const maxRepeatCount = frequency === "monthly" ? 24 : 52;
  const duration = Date.parse(endsAt) - Date.parse(startsAt);
  const summaryStart = allDay ? new Date(`${dayStart}T00:00:00`) : new Date(startsAt);
  const summaryEnd = allDay ? new Date(`${dayEnd}T00:00:00`) : new Date(endsAt);
  const validSummaryRange = Number.isFinite(summaryStart.getTime()) && Number.isFinite(summaryEnd.getTime());
  const summaryRange = validSummaryRange ? (
    allDay ? `${formatCalendarEventDate(summaryStart)}${dayEnd !== dayStart ? ` – ${formatCalendarEventDate(summaryEnd)}` : ""}`
      : `${formatCalendarEventDate(summaryStart)} · ${time.format(summaryStart)} – ${calendarDateKey(summaryStart) === calendarDateKey(summaryEnd) ? "" : `${formatCalendarEventDate(summaryEnd)} · `}${time.format(summaryEnd)}`
  ) : "—";
  const summaryRepeat = meeting?.frequency ? t(calendarRepeatLabels[meeting.frequency])
    : frequency ? `${t(calendarRepeatLabels[frequency])} · ${repeatEndMode === "count" ? repeatCount : repeatEndDate ? formatCalendarEventDate(new Date(`${repeatEndDate}T00:00:00`)) : "—"}`
      : t("calendarNoRepeat");

  function clearAvailability() {
    setBusy(null);
  }

  async function run(action: () => Promise<unknown>, success?: string) {
    setPending(true);
    setError("");
    try {
      await action();
      if (success) {
        onChanged();
        onSuccess(success);
        onClose();
      }
    } catch (err) {
      setError(err.message === "Invalid calendar repeat range" ? t("calendarInvalidRepeatEnd") : translateError(err.message));
      if (err.status === 409 || err.status === 404) onChanged();
    } finally {
      setPending(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError(t("calendarMissingTitle"));
      titleInput.current?.focus();
      return;
    }
    if (allDay ? !dayStart || !dayEnd || dayEnd < dayStart : !(duration > 0)) {
      setTab("details");
      setError(t(allDay ? "calendarInvalidDayRange" : "calendarInvalidTime"));
      return;
    }
    if (frequency && repeatEndMode === "count" && (!Number.isInteger(Number(repeatCount)) || Number(repeatCount) < 2 || Number(repeatCount) > maxRepeatCount)) {
      setTab("options");
      setError(t("calendarInvalidRepeatCount"));
      return;
    }
    const firstDay = allDay ? dayStart : startsAt.slice(0, 10);
    if (frequency === "weekdays" && nonWorkingDays.includes(new Date(`${firstDay}T00:00:00`).getDay())) {
      setTab("details");
      setError(t("calendarWeekdayStart"));
      return;
    }
    if (frequency && repeatEndMode === "date" && (!repeatEndDate || repeatEndDate <= firstDay)) {
      setTab("options");
      setError(t("calendarInvalidRepeatEnd"));
      return;
    }
    const instant = (value: string, original?: string) =>
      original && calendarDateTime(new Date(original)) === value ? original : new Date(value).toISOString();
    const exclusiveEnd = allDay ? calendarDateKey(calendarDay(new Date(`${dayEnd}T00:00:00`), 1)) : null;
    const body = {
      title, description, visibility, kind, room, guestIds,
      timeZone: meeting?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      allDayStart: allDay ? dayStart : null,
      allDayEnd: exclusiveEnd,
      startsAt: allDay ? instant(`${dayStart}T00:00:00`) : instant(startsAt, meeting?.startsAt),
      endsAt: allDay ? instant(`${exclusiveEnd}T00:00:00`) : instant(endsAt, meeting?.endsAt),
    };
    const repeat = frequency ? {
      frequency, ...(repeatEndMode === "date" ? { endOn: repeatEndDate } : { count: Number(repeatCount) }),
    } : undefined;
    void run(
      () => meeting ? api.updateCalendarMeeting(meeting.id, { ...body, revision: meeting.revision, scope }) : api.createCalendarMeeting({ ...body, repeat }),
      t(meeting ? "calendarEventUpdated" : "calendarEventCreated"),
    );
  }

  function findTime() {
    if (!(duration > 0)) {
      setTab("details");
      setError(t("calendarInvalidTime"));
      return;
    }
    const start = calendarDay(new Date(startsAt));
    const end = calendarDay(start, 1);
    const requested = [userId, ...guestIds];
    void run(async () => {
      const { busy } = await api.calendarAvailability({ start: start.toISOString(), end: end.toISOString(), userIds: requested, excludeMeetingId: meeting?.id });
      setBusy(busy);
    });
  }

  const rsvp = meeting?.guests.find(guest => guest.userId === userId)?.status;
  const scopeControl = meeting?.seriesId && (
    <label>{t(rsvp ? "calendarRsvpScope" : "calendarSeriesScope")}
      <select aria-label={t(rsvp ? "calendarRsvpScope" : "calendarSeriesScope")} value={scope} onChange={event => {
        setScope(event.target.value as CalendarScope);
        setConfirmCancel(false);
      }}>
        <option value="occurrence">{t("calendarThisOccurrence")}</option>
        <option value="following">{t("calendarThisAndFollowing")}</option>
        <option value="series">{t("calendarEntireSeries")}</option>
      </select>
    </label>
  );
  const repeatLabel = meeting?.frequency && t(calendarRepeatLabels[meeting.frequency]);
  const dayRange = meeting?.allDayStart && meeting.allDayEnd && (() => {
    const firstDay = new Date(`${meeting.allDayStart}T00:00:00`);
    const lastDay = calendarDay(new Date(`${meeting.allDayEnd}T00:00:00`), -1);
    return <>{t("calendarAllDay")} · <bdi dir="ltr">{formatCalendarEventDate(firstDay)}
      {lastDay > firstDay && ` – ${formatCalendarEventDate(lastDay)}`}</bdi></>;
  })();
  const tabs: EventTab[] = organizer
    ? ["details", ...(kind === "event" ? ["guests" as const] : []), "options", "notes"]
    : ["details", ...(meeting?.guests.length ? ["guests" as const] : []), ...(meeting?.description ? ["notes" as const] : [])];
  const activeTab = tabs.includes(tab) ? tab : "details";
  const [chooseGroup, setChooseGroup] = useState(false);
  const groups = useQuery({
    queryKey: ["calendar-invite-groups", userId],
    enabled: organizer && activeTab === "guests" && chooseGroup,
    staleTime: 0,
    queryFn: async () => {
      const all: { id: string; name: string; members: CalendarPerson[] }[] = [];
      for (let page = 0; ; page++) {
        const result = await api.listGroups({ page });
        all.push(...result.groups);
        if (!result.hasMore) return all;
      }
    },
  });

  function addGroup(id: string) {
    const group = groups.data?.find(item => item.id === id);
    if (!group) return;
    const additions = group.members.filter(member => member.id !== userId && isCalendarMember(member));
    const next = [...new Set([...guestIds, ...additions.map(member => member.id)])];
    if (next.length > 50) {
      setError(t("calendarGroupGuestLimit"));
      return;
    }
    setGuestIds(next);
    setError("");
    setChooseGroup(false);
    clearAvailability();
  }


  function tabPanel(content: ReactNode) {
    return <div key={activeTab} className="echo-calendar-event-panel" id="echo-calendar-event-panel" role={tabs.length > 1 ? "tabpanel" : undefined}
      aria-labelledby={tabs.length > 1 ? `echo-calendar-event-tab-${activeTab}` : undefined}>{content}</div>;
  }

  const tabBar = tabs.length > 1 && (
    <div ref={tabList} className="echo-calendar-event-tabs" role="tablist" aria-label={t("calendarEventDetails")}
      onKeyDown={event => {
        const current = tabs.indexOf(activeTab);
        const direction = language === "he" ? -1 : 1;
        const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
          : event.key === "ArrowRight" ? (current + direction + tabs.length) % tabs.length
          : event.key === "ArrowLeft" ? (current - direction + tabs.length) % tabs.length : -1;
        if (next < 0) return;
        event.preventDefault();
        setTab(tabs[next]);
        tabList.current?.querySelector<HTMLButtonElement>(`#echo-calendar-event-tab-${tabs[next]}`)?.focus();
      }}>
      {tabs.map(key => {
        const Icon = eventTabs[key].icon;
        return <button key={key} type="button" id={`echo-calendar-event-tab-${key}`} role="tab" tabIndex={activeTab === key ? 0 : -1}
          aria-selected={activeTab === key} aria-controls={activeTab === key ? "echo-calendar-event-panel" : undefined}
          onClick={() => setTab(key)}><Icon size={15} aria-hidden="true" />{t(eventTabs[key].label)}
          {key === "guests" && (organizer ? guestIds.length : meeting?.guests.length) ? (
            <small>{organizer ? guestIds.length : meeting?.guests.length}</small>
          ) : null}
        </button>;
      })}
    </div>
  );

  return (
    <Modal title={meeting ? (organizer ? t("calendarEditEvent") : meeting.title) : t("calendarCreateEvent")}
      className="echo-calendar-dialog echo-calendar-event-dialog" closeLabel={t("close")} closeDisabled={pending} onClose={onClose}
      onCloseAutoFocus={event => {
        const trigger = previousFocus.current;
        if (!(trigger instanceof HTMLElement) || !trigger.isConnected) return;
        event.preventDefault();
        trigger.focus({ preventScroll: true });
      }}
      onOpenAutoFocus={event => {
        if (!titleInput.current) return;
        event.preventDefault();
        titleInput.current.focus();
      }}>
      {organizer ? (
        <form onSubmit={save} className="echo-calendar-form echo-calendar-event-body">
          <fieldset className="echo-calendar-event-title-field" disabled={pending}>
            <label>{t("calendarEventTitle")}<input ref={titleInput} required maxLength={160} value={title} onChange={event => setTitle(event.target.value)} /></label>
          </fieldset>
          {tabBar}
          {tabPanel(<fieldset disabled={pending}>
            {activeTab === "details" && <>
              <label className="echo-calendar-all-day-toggle">
                <SunIcon size={16} aria-hidden="true" />
                <span>{t("calendarAllDay")}</span>
                <span className="echo-calendar-all-day-switch">
                  <input type="checkbox" checked={allDay} onChange={event => {
                    if (event.target.checked && !meeting?.allDayStart && startsAt) {
                      setDayStart(startsAt.slice(0, 10));
                      setDayEnd(endsAt.slice(0, 10) || startsAt.slice(0, 10));
                    }
                    setAllDay(event.target.checked);
                    clearAvailability();
                  }} />
                  <span className="echo-calendar-all-day-track" aria-hidden="true" />
                </span>
              </label>
              {allDay ? <div className="echo-calendar-time-fields">
                <label><span className="echo-calendar-field-label">{t("calendarStart")}{fieldDate(dayStart)}</span>
                  <input type="date" required value={dayStart} onChange={event => {
                    setDayStart(event.target.value);
                    if (dayEnd < event.target.value) setDayEnd(event.target.value);
                  }} />
                </label>
                <label><span className="echo-calendar-field-label">{t("calendarEnd")}{fieldDate(dayEnd)}</span>
                  <input type="date" required min={dayStart} value={dayEnd} onChange={event => setDayEnd(event.target.value)} />
                </label>
              </div> : <div className="echo-calendar-time-fields">
                <label><span className="echo-calendar-field-label">{t("calendarStart")}{fieldDate(startsAt)}</span><input type="datetime-local" required value={startsAt} onChange={event => {
                  const next = event.target.value;
                  if (next && duration > 0) setEndsAt(calendarDateTime(new Date(Date.parse(next) + duration)));
                  setStartsAt(next);
                  clearAvailability();
                }} /></label>
                <label><span className="echo-calendar-field-label">{t("calendarEnd")}{fieldDate(endsAt)}</span><input type="datetime-local" required value={endsAt} onChange={event => { setEndsAt(event.target.value); clearAvailability(); }} /></label>
              </div>}
              {kind === "event" && (
                <label>{t("calendarRoom")}<input maxLength={120} value={room} onChange={event => setRoom(event.target.value)} /></label>
              )}
            </>}
            {activeTab === "options" && <>
              <div className="echo-calendar-time-fields">
                <label>{t("calendarEventType")}
                  <select aria-label={t("calendarEventType")} value={kind} onChange={event => {
                    const next = event.target.value as CalendarKind;
                    if (!title || title === t(calendarKindLabels[kind])) setTitle(next === "event" ? "" : t(calendarKindLabels[next]));
                    setKind(next);
                  }}>
                    {Object.entries(calendarKindLabels).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
                  </select>
                </label>
                {repeatLabel && <small>{repeatLabel}</small>}
              </div>
              {!meeting && <div className="echo-calendar-time-fields">
                <label>{t("calendarRepeat")}
                  <select aria-label={t("calendarRepeat")} value={frequency} onChange={event => {
                    const next = event.target.value as CalendarFrequency | "";
                    if (next === "monthly" && Number(repeatCount) > 24) setRepeatCount("12");
                    setFrequency(next);
                  }}>
                    <option value="">{t("calendarNoRepeat")}</option>
                    {Object.entries(calendarRepeatLabels).map(([value, label]) =>
                      <option key={value} value={value}>{t(label)}</option>
                    )}
                  </select>
                </label>
                {frequency && <label>{t("calendarRepeatEnds")}
                  <select value={repeatEndMode} onChange={event => setRepeatEndMode(event.target.value === "date" ? "date" : "count")}>
                    <option value="count">{t("calendarAfterOccurrences")}</option>
                    <option value="date">{t("calendarOnDate")}</option>
                  </select>
                </label>}
                {frequency && (repeatEndMode === "count" ? <label>{t("calendarRepeatCount")}
                  <input type="number" min={2} max={maxRepeatCount} required value={repeatCount}
                    onChange={event => setRepeatCount(event.target.value)} />
                </label> : <label>{t("calendarRepeatEndDate")}
                  <input type="date" required value={repeatEndDate} onChange={event => setRepeatEndDate(event.target.value)} />
                </label>)}
              </div>}
              {kind === "event" ? <>
                <label>{t("calendarVisibility")}
                  <select value={visibility} aria-describedby="echo-calendar-visibility-hint"
                    onChange={event => setVisibility(event.target.value === "workspace" ? "workspace" : "private")}>
                    <option value="private">{t("calendarPrivateEvent")}</option>
                    <option value="workspace">{t("calendarWorkspaceEvent")}</option>
                  </select>
                </label>
                <small id="echo-calendar-visibility-hint">{t(visibility === "workspace" ? "calendarWorkspaceHint" : "calendarPrivateHint")}</small>
              </> : <small>{t("calendarPrivateBlockHint")}</small>}
            </>}
            {activeTab === "notes" && (
              <label>{t("description")}<textarea maxLength={4000} rows={5} value={description} onChange={event => setDescription(event.target.value)} /></label>
            )}
            {activeTab === "guests" && (busy && duration > 0 ? <>
              <button type="button" className="echo-calendar-back-to-guests" onClick={clearAvailability}>{t("calendarBackToGuests")}</button>
              <CalendarAvailability busy={busy} startsAt={new Date(startsAt)} duration={duration}
                people={[userId, ...guestIds].map(id => ({ id, name: name(id) }))}
                onChoose={slot => {
                  setStartsAt(calendarDateTime(slot));
                  setEndsAt(calendarDateTime(new Date(slot.getTime() + duration)));
                  clearAvailability();
                  setTab("details");
                }} />
            </> : <>
              <label>{t("calendarGuests")}<input type="search" disabled={guestIds.length >= 50} placeholder={t("searchPeople")} value={search} onChange={event => setSearch(event.target.value)} /></label>
              <button type="button" aria-expanded={chooseGroup} onClick={() => setChooseGroup(open => !open)}>
                <UsersIcon size={16} aria-hidden="true" /> {t("calendarInviteGroup")}
              </button>
              {chooseGroup && (groups.isPending ? <p role="status">{t("loading")}</p>
                : groups.isError ? <button type="button" onClick={() => void groups.refetch()}>{t("calendarRetry")}</button>
                : !groups.data.length ? <p role="status">{t("calendarNoGroupsToInvite")}</p>
                : <select aria-label={t("calendarInviteGroup")} value="" onChange={event => addGroup(event.target.value)}>
                  <option value="" disabled>{t("calendarChooseGroup")}</option>
                  {groups.data.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
                </select>)}
              {find && !matches.length && <p>{t("calendarNoGuestsFound")}</p>}
              {matches.length > 0 && <ul className="echo-calendar-guest-list">{matches.map(person => (
                <li key={person.id}><button type="button" onClick={() => {
                  setGuestIds([...guestIds, person.id]);
                  setSearch("");
                  clearAvailability();
                }}><bdi>{person.displayName}</bdi> <small dir="ltr">@{person.username}</small></button></li>
              ))}</ul>}
              <CalendarAttendance guests={guestIds.map(id => ({
                userId: id,
                status: meeting?.guests.find(guest => guest.userId === id)?.status ?? "pending",
              }))} name={name} onRemove={id => {
                setGuestIds(guestIds.filter(guest => guest !== id));
                clearAvailability();
              }} />
              {!allDay && <button type="button" onClick={findTime}>{t("calendarFindTime")}</button>}
              {!guestIds.length && !find && <small>{t("calendarNoGuests")}</small>}
            </>)}
          </fieldset>)}
          <div className="echo-calendar-event-footer">
            {scopeControl && <fieldset disabled={pending}>{scopeControl}</fieldset>}
            {error && <p role="alert">{error}</p>}
            {confirmCancel && <p role="alert">{t(scope === "series" ? "calendarConfirmCancelSeries" : scope === "following" ? "calendarConfirmCancelFollowing" : "calendarConfirmCancel")}</p>}
            <div className="echo-calendar-save-summary" aria-label={t("calendarSaveSummary")}>
              <strong>{t("calendarSaveSummary")}</strong>
              <span dir="auto">{summaryRange}</span>
              <small>{summaryRepeat} · {t(kind === "event" ? visibility === "workspace" ? "calendarWorkspaceEvent" : "calendarPrivateEvent" : "calendarPrivateBlockHint")} · {guestIds.length} {t("calendarGuests")}</small>
            </div>
            <ModalActions>
              {meeting && <button type="button" className="echo-calendar-cancel-event" disabled={pending} onClick={() => {
                if (confirmCancel) void run(() => api.cancelCalendarMeeting(meeting.id, scope), t("calendarEventCanceled"));
                else setConfirmCancel(true);
              }}>{t(confirmCancel ? "calendarConfirmCancelButton" : "calendarCancelEvent")}</button>}
              <button type="button" disabled={pending} onClick={onClose}>{t("close")}</button>
              <button type="submit" disabled={pending}>{t("save")}</button>
            </ModalActions>
          </div>
        </form>
      ) : meeting && (
        <div className="echo-calendar-form echo-calendar-event-body">
          {tabBar}
          {tabPanel(<div className="echo-calendar-event-overview">
            {activeTab === "details" && <>
              {meeting.visibility === "workspace" && <span className="echo-calendar-workspace-badge">{t("calendarWorkspaceEvent")}</span>}
              <strong>{dayRange || <>{dateTime(meeting.startsAt)} – {dateTime(meeting.endsAt, calendarDateKey(new Date(meeting.startsAt)) !== calendarDateKey(new Date(meeting.endsAt)))}</>}</strong>
              {meeting.room && <div>{t("calendarRoom")} · <bdi>{meeting.room}</bdi></div>}
              {repeatLabel && <div>{repeatLabel}</div>}
              <div>{t("calendarOrganizer")} · <bdi>{name(meeting.organizerId)}</bdi></div>
            </>}
            {activeTab === "guests" && <CalendarAttendance guests={meeting.guests} name={name} />}
            {activeTab === "notes" && <p className="echo-calendar-description" dir="auto">{meeting.description}</p>}
          </div>)}
          {(canEdit || rsvp || error) && <div className="echo-calendar-event-footer">
            {canEdit && <ModalActions>
              <button className="echo-calendar-edit-primary" type="button" onClick={() => {
                setEditing(true);
                setTab("details");
                window.requestAnimationFrame(() => titleInput.current?.focus());
              }}>{t("calendarEditEvent")}</button>
            </ModalActions>}
            {rsvp && scopeControl && <fieldset disabled={pending}>{scopeControl}</fieldset>}
            {error && <p role="alert">{error}</p>}
            {rsvp && <ModalActions>{rsvpActions.map(([status, label]) => (
              <button key={status} type="button" disabled={pending} aria-pressed={status === rsvp}
                onClick={() => void run(() => api.calendarRsvp(meeting.id, status, scope), t("calendarRsvpSaved"))}>{t(label)}</button>
            ))}</ModalActions>}
          </div>}
        </div>
      )}
    </Modal>
  );
}
