import { createContext, useContext } from "react";
import { MedalIcon } from "lucide-react";

export const HonorsRecipientsContext = createContext<ReadonlySet<string>>(new Set());
export const honorsRecipientsKey = ["honors", "recipients"] as const;

export default function HonorsNameMarker({ userId }: { userId?: string }) {
  const recipients = useContext(HonorsRecipientsContext);
  if (!userId || !recipients.has(userId)) return null;
  return (
    <span className="honors-name-marker" role="img" aria-label="Echo Honors medal recipient" title="Echo Honors">
      <MedalIcon size={14} strokeWidth={1.9} aria-hidden="true" />
    </span>
  );
}
