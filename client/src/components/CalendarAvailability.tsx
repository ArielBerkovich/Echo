import type { CSSProperties } from "react";
import { useI18n } from "../lib/i18n.js";
import { calendarDay, calendarPersonTint, firstAvailableSlot, type BusyBlock } from "../lib/calendarMeetings.js";

export default function CalendarAvailability({ busy, people, startsAt, duration, onChoose }: {
  busy: Record<string, BusyBlock[]>;
  people: { id: string; name: string }[];
  startsAt: Date;
  duration: number;
  onChoose: (date: Date) => void;
}) {
  const { t, language } = useI18n();
  const time = new Intl.DateTimeFormat(language, { timeStyle: "short" });
  const start = calendarDay(startsAt);
  const end = calendarDay(start, 1);
  const span = end.getTime() - start.getTime();
  const at = (position: number) => new Date(start.getTime() + span * position);
  const suggestions: Date[] = [];
  if (people.every(person => Object.hasOwn(busy, person.id))) {
    let search = startsAt;
    const blocks = Object.values(busy).flat();
    while (suggestions.length < 3) {
      const slot = firstAvailableSlot(blocks, search, end, duration);
      if (!slot) break;
      suggestions.push(slot);
      search = new Date(slot.getTime() + Math.max(duration, 1_800_000));
    }
  }
  return (
    <section className="echo-calendar-availability echo-calendar-availability-visual" aria-label={t("calendarAvailability")} aria-live="polite">
      <div className="echo-calendar-availability-axis">
        {[0, .25, .5, .75, 1].map(position => <time key={position}>{time.format(at(position))}</time>)}
      </div>
      <ul>
        {people.map(({ id, name }) => {
          const blocks = busy[id];
          return (
            <li key={id}>
              <bdi>{name}</bdi>
              {blocks ? <div className="echo-calendar-availability-track" role="img" aria-label={blocks.length
                ? blocks.map(block => time.formatRange(new Date(block.start), new Date(block.end))).join(", ")
                : t("calendarFree")}>
                {blocks.map(block => {
                  const left = Math.max(0, (Date.parse(block.start) - start.getTime()) / span);
                  const right = Math.min(1, (Date.parse(block.end) - start.getTime()) / span);
                  return <span key={block.start} style={{
                    "--availability-tint": calendarPersonTint(id), insetInlineStart: `${left * 100}%`,
                    inlineSize: `${Math.max(0, right - left) * 100}%`,
                  } as CSSProperties} />;
                })}
              </div> : <small>{t("calendarNoAvailability")}</small>}
            </li>
          );
        })}
      </ul>
      <div className="echo-calendar-availability-suggestions">
        {suggestions.length ? suggestions.map(slot => <button key={slot.getTime()} type="button" onClick={() => onChoose(slot)}>
          {t("calendarUseTime")} {time.formatRange(slot, new Date(slot.getTime() + duration))}
        </button>) : <p>{t("calendarNoSlot")}</p>}
      </div>
    </section>
  );
}
