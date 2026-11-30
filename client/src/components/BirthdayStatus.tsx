import { useI18n } from "../lib/i18n.js";
import { isBirthdayToday } from "../lib/isBirthdayToday.js";

export default function BirthdayStatus({ birthday, iconOnly = false }: { birthday?: string | null; iconOnly?: boolean }) {
  const { t } = useI18n();
  if (!isBirthdayToday(birthday)) return null;
  const label = t("birthdayToday");
  return (
    <span
      className={iconOnly ? "birthday-status birthday-status-icon-only" : "birthday-status"}
      data-testid="birthday-status"
      aria-label={label}
      title={label}
    >
      <span className="birthday-status-icon" aria-hidden="true">
        <svg className="birthday-party-popper" viewBox="0 0 24 24" focusable="false">
          <path d="M3.5 20.5 7.2 9a1 1 0 0 1 1.7-.4l7.5 7.5a1 1 0 0 1-.4 1.7L4.5 21.5a.8.8 0 0 1-1-1Z" fill="#ec4899" stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" paintOrder="stroke" />
          <path d="m6.7 12.6 6.7 6.1-3.5 1.1-4.3-3.9Z" fill="#fbbf24" />
          <path d="M11.6 8.2c2.2-.3 3.2-1.9 2.9-4.2" fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" />
          <path d="M16 12.1c.8-1.8 2.4-2.4 4.4-1.8" fill="none" stroke="#a78bfa" strokeWidth="2" strokeLinecap="round" />
          <circle cx="20" cy="4.5" r="1.4" fill="#fbbf24" />
        </svg>
      </span>
      <span className={iconOnly ? "sr-only" : undefined}>{label}</span>
    </span>
  );
}
