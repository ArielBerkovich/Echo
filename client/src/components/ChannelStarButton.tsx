import { StarIcon } from "lucide-react";
import { useI18n } from "../lib/i18n.js";

export default function ChannelStarButton({ channel, isChannelStarred, onToggleChannelStarred }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className={`dm-starred-toggle ${isChannelStarred ? "active" : ""}`}
      data-testid="channel-starred-toggle"
      aria-label={isChannelStarred ? `Remove #${channel.name} from Starred` : `Mark #${channel.name} as Starred`}
      aria-pressed={isChannelStarred}
      title={isChannelStarred ? t("unstarChannel") : t("starChannel")}
      onClick={() => onToggleChannelStarred?.(channel.id)}
    >
      <StarIcon size={20} strokeWidth={1.9} fill={isChannelStarred ? "currentColor" : "none"} />
    </button>
  );
}
