import { useRef } from "react";
import { calendarDay } from "../lib/calendarMeetings.js";
import { useI18n } from "../lib/i18n.js";
import Modal from "./Modal.js";
import CalendarMiniMonth from "./CalendarMiniMonth.js";

export default function CalendarDatePicker({ date, firstDay, onSelect, onClose }: {
  date: Date;
  firstDay: number;
  onSelect: (date: Date) => void;
  onClose: () => void;
}) {
  const previousFocus = useRef(document.activeElement);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const { t } = useI18n();

  return (
    <Modal title={t("calendarJumpToDate")} closeLabel={t("close")} className="echo-calendar-date-picker" onClose={onClose}
      onCloseAutoFocus={event => {
        const trigger = previousFocus.current;
        if (!(trigger instanceof HTMLElement) || !trigger.isConnected) return;
        event.preventDefault();
        trigger.focus({ preventScroll: true });
      }}
      onOpenAutoFocus={event => {
        if (!selectedButton.current) return;
        event.preventDefault();
        selectedButton.current.focus();
      }}>
      <CalendarMiniMonth date={date} firstDay={firstDay} onSelect={onSelect} selectedButton={selectedButton} />
      <button type="button" className="echo-calendar-date-picker-today" onClick={() => onSelect(calendarDay(new Date()))}>
        {t("calendarToday")}
      </button>
    </Modal>
  );
}
