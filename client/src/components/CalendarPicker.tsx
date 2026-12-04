import { useEffect, useRef, useState, type CSSProperties } from "react";
import { CheckIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { useI18n } from "../lib/i18n.js";
import Avatar from "./Avatar.js";
import { isCalendarSelectable, type CalendarPerson } from "../lib/calendarMeetings.js";

export default function CalendarPicker({ users, userId, selected, colors, visible, showMine, onToggleMine, onToggle, onRemove, onToggleVisibility }: {
  users: CalendarPerson[];
  userId: string;
  selected: string[];
  colors: ReadonlyMap<string, string>;
  visible: string[];
  showMine: boolean;
  onToggleMine: () => void;
  onToggle: (id: string) => void;
  onRemove: (id: string) => void;
  onToggleVisibility: (id: string) => void;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const query = search.trim().toLocaleLowerCase();
  const matches = users.filter(person => person.id !== userId && isCalendarSelectable(person) &&
    person.displayName.toLocaleLowerCase().includes(query)).slice(0, 20);
  const selectedPeople = selected.map(id => {
    const person = users.find(candidate => candidate.id === id);
    return { id, name: person?.displayName ?? t("calendarUnknownGuest"), avatarUrl: person?.avatarUrl };
  });

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  return (
    <div className="echo-calendar-calendar-row">
      <div className="echo-calendar-inline-picker" ref={picker} onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }} onKeyDown={event => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          input.current?.focus();
          setOpen(false);
          return;
        }
        if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.target.type === "checkbox") {
          event.preventDefault();
          event.target.click();
          return;
        }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        function moveFocus() {
          const choices = Array.from(results.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? []);
          const index = choices.findIndex(choice => choice === document.activeElement);
          if (index === 0 && step < 0) input.current?.focus();
          else choices[index < 0 ? (step < 0 ? choices.length - 1 : 0) : index + step]?.focus();
        }
        if (open) moveFocus();
        else {
          setOpen(true);
          window.requestAnimationFrame(moveFocus);
        }
      }}>
        <div className="echo-calendar-picker-field">
          <SearchIcon size={15} aria-hidden="true" />
          <input ref={input} type="search" spellCheck={false} value={search} aria-label={t("calendarSearchCalendars")}
            placeholder={t("calendarSearchCalendars")} aria-controls={open ? "echo-calendar-picker-results" : undefined}
            onClick={() => setOpen(true)} onFocus={() => setOpen(true)} onChange={event => { setSearch(event.target.value); setOpen(true); }} />
        </div>
        {open && <div ref={results} id="echo-calendar-picker-results" className="echo-calendar-picker-results" role="group" aria-label={t("calendarChoose")}>
          {matches.length ? matches.map(person => {
            const checked = selected.includes(person.id);
            return (
              <label key={person.id} className="echo-calendar-picker-option" data-selected={checked || undefined}>
                <span className="echo-calendar-picker-avatar" aria-hidden="true">
                  <Avatar name={person.displayName} src={person.avatarUrl} size={34} />
                </span>
                <span className="echo-calendar-picker-name">
                  <bdi>{person.displayName}</bdi>
                </span>
                <span className="echo-calendar-picker-action">
                  <input type="checkbox" checked={checked} onChange={() => onToggle(person.id)} />
                  <span className="echo-calendar-picker-action-icon" aria-hidden="true">
                    {checked ? <CheckIcon size={16} strokeWidth={2.6} /> : <PlusIcon size={16} strokeWidth={2.2} />}
                  </span>
                </span>
              </label>
            );
          }) : <p role="status">{t("calendarNoGuestsFound")}</p>}
        </div>}
      </div>
      <section className="echo-calendar-list" aria-labelledby="echo-calendar-list-title">
        <header className="echo-calendar-list-heading">
          <h2 id="echo-calendar-list-title">{t("calendarList")}</h2>
          <span>{selectedPeople.length + 1}</span>
        </header>
        <div className="echo-calendar-selected-calendars" role="group" aria-labelledby="echo-calendar-list-title">
          <label className="echo-calendar-selected-calendar" data-visible={showMine || undefined}>
            <input type="checkbox" checked={showMine} onChange={onToggleMine} />
            <bdi>{t("calendarMine")}</bdi>
          </label>
          {selectedPeople.map(({ id, name, avatarUrl }) => (
            <div key={id} className="echo-calendar-selected-calendar" data-visible={visible.includes(id) || undefined}>
              <label>
                <input type="checkbox" checked={visible.includes(id)} onChange={() => onToggleVisibility(id)}
                  style={{ "--calendar-person-color": colors.get(id) } as CSSProperties} />
                <span className="echo-calendar-selected-avatar" aria-hidden="true">
                  <Avatar name={name} src={avatarUrl} size={24} />
                </span>
                <span className="echo-calendar-selected-calendar-copy">
                  <bdi>{name}</bdi>
                </span>
              </label>
              <button type="button" className="echo-calendar-remove-calendar" onClick={() => onRemove(id)}
                aria-label={`${t("calendarRemoveCalendar")} · ${name}`}>
                <XIcon size={14} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
