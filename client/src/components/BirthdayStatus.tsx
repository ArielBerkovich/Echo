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
        {iconOnly ? (
          <svg className="birthday-party-popper" viewBox="0 0 24 24" focusable="false">
            <path d="M3.5 20.5 7.2 9a1 1 0 0 1 1.7-.4l7.5 7.5a1 1 0 0 1-.4 1.7L4.5 21.5a.8.8 0 0 1-1-1Z" fill="#ec4899" stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" paintOrder="stroke" />
            <path d="m6.7 12.6 6.7 6.1-3.5 1.1-4.3-3.9Z" fill="#fbbf24" />
            <path d="M11.6 8.2c2.2-.3 3.2-1.9 2.9-4.2" fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" />
            <path d="M16 12.1c.8-1.8 2.4-2.4 4.4-1.8" fill="none" stroke="#a78bfa" strokeWidth="2" strokeLinecap="round" />
            <circle cx="20" cy="4.5" r="1.4" fill="#fbbf24" />
          </svg>
        ) : (
          <svg className="birthday-party-popper" viewBox="0 0 24 24" focusable="false">
            <path d="m5.1 18.6 8.2-10.2 5.2 4.7-10.1 8.1a1.9 1.9 0 0 1-2.7-2.6Z" fill="#fb7185" stroke="#fff" strokeLinejoin="round" strokeWidth="1.5" paintOrder="stroke" />
            <path d="m5.2 18.5 3.2 2.9-4.4 1.1 1.2-4Z" fill="#fbbf24" />
            <path d="m8.4 16.1 2.8 2.4m.2-5.4 2.8 2.4m.2-5.4 2.8 2.4" fill="none" stroke="#fff7ed" strokeLinecap="round" strokeWidth="1.1" />
            <path d="m6.2 5.1 1.2 1.4m7-3.3-.4 1.8m5.9 1.7-1.7.7m1.9 6.8 1.8.4" fill="none" stroke="#7c3aed" strokeLinecap="round" strokeWidth="1.6" />
            <circle cx="12.1" cy="5.5" r="1" fill="#06b6d4" />
            <circle cx="20.4" cy="3.4" r=".9" fill="#f59e0b" />
          </svg>
        )}
      </span>
      <span className={iconOnly ? "sr-only" : undefined}>{label}</span>
    </span>
  );
}
