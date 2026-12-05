import { useRef, useState, type Ref } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { calendarDateKey, calendarDay } from "../lib/calendarMeetings.js";
import { useI18n } from "../lib/i18n.js";

export default function CalendarMiniMonth({ date, firstDay, onSelect, eventDays, selectedButton }: {
  date: Date;
  firstDay: number;
  onSelect: (date: Date) => void;
  eventDays?: ReadonlySet<string>;
  selectedButton?: Ref<HTMLButtonElement>;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const { language, t } = useI18n();
  const [month, setMonth] = useState(() => new Date(date.getFullYear(), date.getMonth(), 1));
  const todayKey = calendarDateKey(new Date());
  const selectedKey = calendarDateKey(date);
  const monthKey = calendarDateKey(month).slice(0, 7);
  const offset = (month.getDay() - firstDay + 7) % 7;
  const limit = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const fullDate = new Intl.DateTimeFormat(language, { dateStyle: "full" });
  const weekday = new Intl.DateTimeFormat(language, { weekday: "short" });

  return (
    <div className="echo-calendar-mini-month">
      <div className="echo-calendar-date-picker-header">
        <strong aria-live="polite">{month.toLocaleDateString(language, { month: "long", year: "numeric" })}</strong>
        {[-1, 1].map(step => {
          const Icon = (step < 0) !== (language === "he") ? ChevronLeftIcon : ChevronRightIcon;
          const label = t(step < 0 ? "calendarPreviousMonth" : "calendarNextMonth");
          return (
            <button key={step} type="button" aria-label={label} title={label}
              disabled={step < 0 ? month.getFullYear() === 1000 && month.getMonth() === 0 : month.getFullYear() === 9999 && month.getMonth() === 11}
              onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + step, 1))}>
              <Icon size={17} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      <div className="echo-calendar-mini-grid" ref={grid}>
        {Array.from({ length: 7 }, (_, index) => (
          <span key={index}>{weekday.format(new Date(2024, 0, 7 + firstDay + index))}</span>
        ))}
        {Array.from({ length: offset + limit }, (_, index) => {
          const day = index - offset;
          if (day < 0) return <span key={index} aria-hidden="true" />;
          const current = calendarDay(month, day);
          const key = calendarDateKey(current);
          return (
            <button key={index} ref={key === selectedKey ? selectedButton : undefined} type="button" aria-label={fullDate.format(current)}
              tabIndex={key === selectedKey || (day === 0 && !selectedKey.startsWith(monthKey)) ? 0 : -1}
              aria-current={key === todayKey ? "date" : undefined} aria-pressed={key === selectedKey}
              data-event={eventDays?.has(key) || undefined} data-day={day} onKeyDown={event => {
                const horizontal = language === "he" ? -1 : 1;
                const steps = { ArrowLeft: -horizontal, ArrowRight: horizontal, ArrowUp: -7, ArrowDown: 7 };
                const step = steps[event.key];
                if (!step) return;
                event.preventDefault();
                grid.current?.querySelector<HTMLButtonElement>(`button[data-day="${day + step}"]`)?.focus();
              }}
              onClick={() => onSelect(current)}>{current.getDate()}</button>
          );
        })}
      </div>
    </div>
  );
}
