import HonorsNameMarker from "./HonorsNameMarker.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api.js";
import { queryKeys } from "../lib/queryClient.js";
import { BellOffIcon, CheckCircle2Icon, ChevronDownIcon, HashIcon, ListFilterIcon, LockKeyholeIcon, MailOpenIcon, MessageCircleIcon, SquarePenIcon, StarIcon } from "lucide-react";
import Avatar, { GroupAvatar } from "./Avatar.js";
import BirthdayStatus from "./BirthdayStatus.js";
import { relativeTime } from "../lib/time.js";
import { useAuthUrls } from "../lib/useAuthUrl.js";
import { shortcutTitle } from "../lib/keyboardShortcuts.js";
import { useI18n } from "../lib/i18n.js";

// Sidebar previews only need workspace custom emoji. Native shortcode
// expansion belongs to the full Markdown renderer, which is loaded with a
// conversation/feed instead of adding the complete emoji dataset to startup.
function tokenizePreviewEmojiShortcodes(text, customEmojis) {
  const customByName = new Map(customEmojis.map((emoji) => [emoji.name.toLowerCase(), emoji.url]));
  const shortcode = /:([a-z0-9_+.-]+):/gi;
  const tokens = [];
  let last = 0;
  let match;
  while ((match = shortcode.exec(text))) {
    if (match.index > last) tokens.push({ type: "text", value: text.slice(last, match.index) });
    const url = customByName.get(match[1].toLowerCase());
    tokens.push(url ? { type: "custom", value: url, alt: match[0] } : { type: "text", value: match[0] });
    last = match.index + match[0].length;
  }
  if (last < text.length) tokens.push({ type: "text", value: text.slice(last) });
  return tokens;
}

function StartConversationButton({ onClick }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="add-channel start-conversation"
      data-testid="start-dm"
      onClick={onClick}
      title={shortcutTitle(t("newMessage"), "new-message")}
      aria-label={t("newMessage")}
    >
      <SquarePenIcon size={15} strokeWidth={2} aria-hidden="true" />
    </button>
  );
}

// Keep previews compact while allowing each emoji image to occupy one slot.
function Preview({ body, customEmojis }) {
  const { t } = useI18n();
  if (!body) return t("noMessagesYet");
  const normalized = body.replace(/\s+/g, " ").trim();
  const tokens = tokenizePreviewEmojiShortcodes(normalized, customEmojis);
  const output = [];
  let length = 0;
  for (const token of tokens) {
    if (length >= 40) break;
    if (token.type === "custom") {
      output.push(<img key={`custom-${output.length}`} className="custom-emoji" src={token.value} alt={token.alt} />);
      length += 1;
      continue;
    }
    const value = token.value.slice(0, 40 - length);
    output.push(value);
    length += value.length;
  }
  return output;
}

// An avatar with a presence dot in the corner (green = online, grey = offline).
function PresenceAvatar({ name, src, size, online, showPresence = true }) {
  const { t } = useI18n();
  return (
    <span className="avatar-wrap">
      <Avatar name={name} src={src} size={size} />
      {showPresence && <span className={`presence-dot ${online ? "online" : "offline"}`} title={online ? t("online") : t("offline")} />}
    </span>
  );
}

function DmAvatar({ group, name, src, size, online, showPresence }) {
  return group
    ? <GroupAvatar size={size} />
    : <PresenceAvatar name={name} src={src} size={size} online={online} showPresence={showPresence} />;
}

function slug(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const MAX_DM_TITLE_CHARS = 48;

function truncateDmTitle(text) {
  const value = String(text || "");
  return value.length > MAX_DM_TITLE_CHARS
    ? value.slice(0, MAX_DM_TITLE_CHARS - 1) + "…"
    : value;
}

export default function Sidebar({
  user,
  channels,
  dms = [],
  hidden,
  starredIds = new Set(),
  starredChannelIds = new Set(),
  onlineIds = new Set(),
  activeChannel,
  mode = "home",
  onSelect,
  onPrefetchChannel,
  onNewChannel,
  onOpenGroups,
  onBrowseChannels,
  browsingChannels = false,
  publicChannelCount = null,
  onStartConversation,
  onOpenDm,
  onPrefetchDm,
  onHideDm,
  onHideChannel,
  onToggleChannelStarred,
  customEmojis = [],
}) {
  const { t } = useI18n();
  const { data: settings } = useQuery({ queryKey: queryKeys.notificationSettings, queryFn: api.getNotificationSettings });
  const hoverTimer = useRef<number | undefined>(undefined);
  function cancelHover() {
    window.clearTimeout(hoverTimer.current);
  }
  useEffect(() => cancelHover, []);

  function channelActions(channel) {
    return {
      onMouseEnter() {
        cancelHover();
        hoverTimer.current = window.setTimeout(() => onPrefetchChannel?.(channel.id), 100);
      },
      onMouseLeave: cancelHover,
      onFocus() {
        cancelHover();
        onPrefetchChannel?.(channel.id);
      },
      onClick() {
        cancelHover();
        onSelect(channel);
      },
    };
  }

  function indicators(conversation, showUnread = true) {
    const { id, unread, unreadMentions } = conversation;
    const muted = settings?.conversations?.[id] === "mute";
    if (!muted && !(showUnread && unread)) return null;
    return (
      <span className="conversation-signals">
        {muted && <BellOffIcon size={14} role="img" aria-label={t("notificationsMuted")} />}
        {showUnread && unread > 0 && (
          <span role="img" aria-label={t("unreadCount").replace("{count}", unread) +
            (unreadMentions ? ", " + t("directMentionCount").replace("{count}", unreadMentions) : "")}
            className={unreadMentions ? "mention-total" : "unread-dot"}>
            {unreadMentions ? `@${unreadMentions > 99 ? "99+" : unreadMentions}` : null}
          </span>
        )}
      </span>
    );
  }
  const dmsOnly = mode === "dms";
  const filterKey = dmsOnly ? "dms" : "home";
  const [filters, setFilters] = useState({ home: "", dms: "" });
  const filter = filters[filterKey];
  const updateFilter = (value) => setFilters((current) => ({ ...current, [filterKey]: value }));
  const [chCollapsed, setChCollapsed] = useState(false); // Channels section collapsed?
  const [starredCollapsed, setStarredCollapsed] = useState(false); // Starred section collapsed?
  const [dmCollapsed, setDmCollapsed] = useState(false); // DMs section collapsed?
  const [filterOpen, setFilterOpen] = useState(dmsOnly);
  const [unreadByView, setUnreadByView] = useState({ home: false, dms: false });
  const unreadOnly = unreadByView[filterKey];
  const updateUnreadOnly = (value) => setUnreadByView((current) => ({ ...current, [filterKey]: value }));
  const emojiUrls = useMemo(() => customEmojis.map((emoji) => emoji.url), [customEmojis]);
  const authUrls = useAuthUrls(emojiUrls);
  const previewEmojis = customEmojis
    .map((emoji) => ({ ...emoji, url: authUrls.get(emoji.url) }))
    .filter((emoji) => emoji.url);
  const hiddenSet = hidden || new Set();
  const f = filter.trim().toLowerCase();
  // A filter overrides a collapsed section so matches are always visible.
  const showChannels = !chCollapsed || !!f;
  const showStarred = !starredCollapsed || !!f;
  const showDms = !dmCollapsed || !!f;
  const shownChannels = channels
    .filter((c) => !hiddenSet.has(c.id))
    .filter((c) => !unreadOnly || c.unread > 0)
    .filter((c) => !f || c.name.toLowerCase().includes(f));
  const dmPeople = (conversation) => conversation.participants?.filter((person) => person.id !== user.id) || [conversation.withUser];
  const dmLabel = (conversation) => {
    if (conversation.isGroup && conversation.name && !conversation.name.startsWith("dm-")) return conversation.name;
    return dmPeople(conversation).map((person) => person.displayName).join(", ");
  };
  const shownDms = dms
    .filter((c) => !unreadOnly || c.unread > 0)
    .filter((c) => !f || dmLabel(c).toLowerCase().includes(f));
  // Starred DMs get their own section; the rest stay under "Direct Messages".
  const starredDms = shownDms.filter((c) => {
    const people = dmPeople(c);
    return people.length === 1 ? starredIds.has(people[0].id) : starredChannelIds.has(c.id);
  });
  const regularDms = shownDms.filter((c) => !starredDms.includes(c));
  const starredChannels = shownChannels.filter((c) => starredChannelIds.has(c.id));
  const regularChannels = shownChannels.filter((c) => !starredChannelIds.has(c.id));

  // Compact DM row used by both the Starred and Direct Messages sections.
  const renderDmRow = (conv) => {
    const people = dmPeople(conv);
    const active = activeChannel?.type === "dm" && activeChannel?.id === conv.id;
    const unread = conv.unread > 0;
    const isStarred = people.length === 1 ? starredIds.has(people[0].id) : starredChannelIds.has(conv.id);
    const label = conv.isSelf ? `${conv.withUser.displayName} (${t("you")})` : dmLabel(conv);
    const displayLabel = truncateDmTitle(label);
    return (
      <div key={conv.id} className={`channel-item dm-item ${active ? "active" : ""} ${unread ? "unread" : ""}`} data-testid={`dm-row-${slug(conv.withUser.displayName)}`}>
        <button
          className="dm-open"
          data-testid={`dm-open-${slug(conv.withUser.displayName)}`}
          onClick={() => onOpenDm({ ...conv.withUser, participants: people }, conv.isSelf)}
          onMouseEnter={() => onPrefetchDm?.(conv.id)}
          onFocus={() => onPrefetchDm?.(conv.id)}
        >
          <DmAvatar
            group={people.length > 1}
            name={label}
            src={people.length === 1 ? people[0].avatarUrl : null}
            size={20}
            online={people.length === 1 && onlineIds.has(people[0].id)}
            showPresence={!(["azure", "system"].includes(conv.withUser.username))}
          />
          <span className="dm-name-with-status">
            <span className="dm-name" aria-label={label}><bdi dir="auto">{displayLabel}</bdi></span>
            {people.length === 1 && <BirthdayStatus birthday={people[0].birthday} iconOnly />}
              {people.length === 1 && <HonorsNameMarker userId={people[0].id} />}
          </span>
          {indicators(conv)}
        </button>
        <button
          className={`dm-remove ${isStarred ? "reserved" : ""}`}
          data-testid={`dm-remove-${slug(conv.withUser.displayName)}`}
          title={isStarred ? undefined : t("removeConversation")}
          onClick={() => onHideDm(conv)}
          disabled={isStarred}
          aria-hidden={isStarred}
          tabIndex={isStarred ? -1 : 0}
        >
          {dmsOnly ? t("remove") : "✕"}
        </button>
      </div>
    );
  };

  const starredSection = (starredDms.length > 0 || starredChannels.length > 0) ? (
    <>
      <div className="section-label section-toggle starred-section-label">
        <button
          type="button"
          className="sl-collapse"
          data-testid="starred-toggle"
          onClick={() => setStarredCollapsed((v) => !v)}
          aria-expanded={!starredCollapsed}
        >
          <Chevron collapsed={starredCollapsed && !f} />
          <StarIcon className="section-icon starred-icon" size={12} strokeWidth={2.5} aria-hidden="true" />
          <span className="starred-label">{t("starred")}</span>
        </button>
      </div>
      {showStarred && starredChannels.map((c) => (
        <button
          key={c.id}
          type="button"
          className={`channel-item channel-row starred-channel-row ${!browsingChannels && activeChannel?.id === c.id ? "active" : ""} ${c.unread ? "unread" : ""}`}
          data-testid={`starred-channel-row-${slug(c.name)}`}
          aria-current={!browsingChannels && activeChannel?.id === c.id ? "page" : undefined}
          {...channelActions(c)}
        >
          <span className="ch-mark">{c.type === "app" ? "▣" : c.type === "private" ? <LockKeyholeIcon className="ch-lock" size={11} strokeWidth={1.6} /> : "#"}</span>
          <span className="ci-name">{c.name}</span>{indicators(c)}
        </button>
      ))}
      {showStarred && starredDms.map(renderDmRow)}
    </>
  ) : null;

  return (
    <aside className={`sidebar ${dmsOnly ? "dms-view" : ""}`} data-testid="sidebar">
      {dmsOnly && (
        <div className="sidebar-header" data-testid="dms-header">
          <span className="brand-sm">{t("directMessages")}</span>
        </div>
      )}
      {!dmsOnly && (
        <div className="sidebar-header home-sidebar-header" data-testid="home-header">
          <span className="brand-sm">{t("home")}</span>
          <div className="sidebar-actions" role="group" aria-label={t("sidebarActions")}>
            <button
              type="button"
              className={`add-channel filter-button ${filterOpen || unreadOnly ? "active" : ""}`}
              data-testid="sidebar-filter-toggle"
              onClick={() => {
                setFilterOpen((open) => !open);
                if (filterOpen) {
                  updateFilter("");
                  updateUnreadOnly(false);
                }
              }}
              title={filterOpen || unreadOnly ? t("closeFilter") : t("filter")}
              aria-label={filterOpen || unreadOnly ? t("closeFilter") : t("filterChannelsAndDms")}
              aria-pressed={filterOpen || unreadOnly}
            >
              <ListFilterIcon size={14} strokeWidth={1.9} aria-hidden="true" />
            </button>
            <button type="button" className="add-channel" data-testid="create-channel" onClick={onNewChannel} title={shortcutTitle(t("createChannel"), "create-channel")} aria-label={t("createChannel")}>
              <span className="add-channel-mark" aria-hidden="true">
                <span />
                <span />
              </span>
            </button>
            <StartConversationButton onClick={onStartConversation} />
          </div>
        </div>
      )}
      {(dmsOnly || filterOpen) && (
        <div className="dm-find">
          <div className="sidebar-filter-row">
            <input
              data-testid="sidebar-filter"
              value={filter}
              onChange={(e) => updateFilter(e.target.value)}
              placeholder={dmsOnly ? t("findADm") : t("filterChannelsAndDms")}
              autoFocus={!dmsOnly}
            />
            {dmsOnly && <StartConversationButton onClick={onStartConversation} />}
          </div>
          {!dmsOnly && (
            <div className="sidebar-filter-modes" role="group" aria-label={t("conversationFilterMode")}>
              <button
                type="button"
                className={`sidebar-filter-mode ${!unreadOnly ? "active" : ""}`}
                data-testid="sidebar-filter-all"
                onClick={() => updateUnreadOnly(false)}
                aria-label={t("showAllConversations")}
                aria-pressed={!unreadOnly}
              >
                {t("allConversations")}
              </button>
              <button
                type="button"
                className={`sidebar-filter-mode ${unreadOnly ? "active" : ""}`}
                data-testid="sidebar-unread-toggle"
                onClick={() => updateUnreadOnly(true)}
                aria-label={t("showUnreadConversations")}
                aria-pressed={unreadOnly}
              >
                <MailOpenIcon size={14} strokeWidth={1.9} aria-hidden="true" />
                <span>{t("unreadOnly")}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {dmsOnly ? (
        <div className="channel-list">
          {/* Message yourself — always pinned at the top */}
          <div className={`dm-rich dm-self ${activeChannel?.type === "dm" && activeChannel?.dmUserId === user.id ? "active" : ""}`} data-testid="dm-self-row">
            <button className="dm-open" data-testid="dm-self-open" onClick={() => onOpenDm(user, true)}>
              <PresenceAvatar name={user.displayName} src={user.avatarUrl} size={38} online />
              <div className="dm-text">
                <div className="dm-row-top">
                  <span className="dm-name" dir="auto">{user.displayName} <span className="dm-self-tag">{t("you")}</span></span>
                </div>
                <div className="dm-preview">{t("notesToSelf")}</div>
              </div>
            </button>
          </div>
          {shownDms.filter((c) => !c.isSelf).map((conv) => {
            const people = dmPeople(conv);
            const label = dmLabel(conv);
            const displayLabel = truncateDmTitle(label);
            const active = activeChannel?.type === "dm" && activeChannel?.id === conv.id;
            const unread = conv.unread > 0;
            const isStarred = people.length === 1 ? starredIds.has(people[0].id) : starredChannelIds.has(conv.id);
            return (
              <div key={conv.id} className={`dm-rich ${active ? "active" : ""} ${unread ? "unread" : ""}`} data-testid={`dm-row-${slug(label)}`}>
                <button className="dm-open" data-testid={`dm-open-${slug(label)}`} onClick={() => onOpenDm({ ...conv.withUser, participants: people })}>
                  <DmAvatar
                    group={people.length > 1}
                    name={label}
                    src={people.length === 1 ? people[0].avatarUrl : null}
                    size={38}
                    online={people.length === 1 && onlineIds.has(people[0].id)}
                    showPresence={!(["azure", "system"].includes(conv.withUser.username))}
                  />
                  <div className="dm-text">
                    <div className="dm-row-top">
                      <span className="dm-name-with-status">
                        <span className="dm-name" dir="auto">{displayLabel}</span>
                        {people.length === 1 && <BirthdayStatus birthday={people[0].birthday} iconOnly />}
              {people.length === 1 && <HonorsNameMarker userId={people[0].id} />}
                      </span>
                      {indicators(conv, !!conv.unreadMentions)}
                      {unread && !conv.unreadMentions && <span className="unread-badge" aria-label={t("unreadCount").replace("{count}", conv.unread)}>{conv.unread > 99 ? "99+" : conv.unread}</span>}
                      <span className="dm-time">{relativeTime(conv.lastAt)}</span>
                    </div>
                    <div className="dm-preview" dir="auto">
                      {conv.lastFromMe ? `${t("you")}: ` : ""}
                      <Preview body={conv.lastBody} customEmojis={previewEmojis} />
                    </div>
                  </div>
                </button>
              </div>
            );
          })}
          {shownDms.filter((c) => !c.isSelf).length === 0 && (
            <div className="dm-empty">{filter ? (t("noMatches")) : t("noConversationsYet")}</div>
          )}
        </div>
      ) : (
        // One scrolling list; the Channels and Direct Messages sections each
        // collapse from their header so you can shrink one to see the other.
        <div className="channel-list">
          {unreadOnly && shownChannels.length === 0 && shownDms.length === 0 ? (
            <div className="sidebar-caught-up" data-testid="unread-empty-state">
              <CheckCircle2Icon size={22} strokeWidth={1.8} aria-hidden="true" />
              <span>{t("allCaughtUp")}</span>
            </div>
          ) : <>
          {starredSection}
          <div className="section-label section-toggle channels-section-label">
            <button
              type="button"
              className="sl-collapse"
              data-testid="channels-toggle"
              onClick={() => setChCollapsed((v) => !v)}
              aria-expanded={!chCollapsed}
            >
              <Chevron collapsed={chCollapsed && !f} />
              <HashIcon className="section-icon" size={12} strokeWidth={2.5} aria-hidden="true" />
              <span>{t("channels")}</span>
            </button>
          </div>
          {showChannels &&
            regularChannels.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`channel-item channel-row ${!browsingChannels && activeChannel?.id === c.id ? "active" : ""} ${c.unread ? "unread" : ""}`}
                data-testid={`channel-row-${slug(c.name)}`}
                aria-current={!browsingChannels && activeChannel?.id === c.id ? "page" : undefined}
                {...channelActions(c)}
              >
                <span className="ch-mark">{c.type === "app" ? "▣" : c.type === "private" ? <LockKeyholeIcon className="ch-lock" size={11} strokeWidth={1.6} /> : "#"}</span>
                <span className="ci-name">{c.name}</span>{indicators(c)}
              </button>
            ))}
          {showChannels && shownChannels.length === 0 && (
            <div className="dm-empty">
              {unreadOnly ? t("noUnreadChannels") : filter ? t("noMatchingChannels") : t("noChannelsYet")}
            </div>
          )}
          <div className="section-label dm-label section-toggle" data-testid="home-dm-section">
            <button
              type="button"
              className="sl-collapse"
              data-testid="dms-toggle"
              onClick={() => setDmCollapsed((v) => !v)}
              aria-expanded={!dmCollapsed}
            >
              <Chevron collapsed={dmCollapsed && !f} />
              <MessageCircleIcon className="section-icon" size={12} strokeWidth={2.5} aria-hidden="true" />
              <span>{t("directMessages")}</span>
            </button>
          </div>
          {showDms && regularDms.map(renderDmRow)}
          {showDms && regularDms.length === 0 && (
            <div className="dm-empty">
              {unreadOnly ? t("noUnreadDms") : filter ? t("noMatchingDms") : t("composeToStartConversation")}
            </div>
          )}
          </>}
        </div>
      )}
    </aside>
  );
}

// Section collapse chevron — points down when expanded, right when collapsed.
function Chevron({ collapsed }) {
  return <ChevronDownIcon className={`sl-chevron ${collapsed ? "collapsed" : ""}`} size={11} strokeWidth={2.4} />;
}
