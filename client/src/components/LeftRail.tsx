import { useEffect, useRef, useState } from "react";
import { ActivityIcon, AlarmClockIcon, BookmarkIcon, CalendarDaysIcon, CompassIcon, ContactRoundIcon, HomeIcon, MessageSquareTextIcon, SettingsIcon } from "lucide-react";
import Avatar from "./Avatar.js";
import railLogo from "../assets/echo-rail.svg";
import { LeaveIcon, MoreIcon } from "./Icons.js";
import ProfilePictureDialog from "./ProfilePictureDialog.js";
import DisplayNameDialog from "./DisplayNameDialog.js";
import ConfirmDialog from "./ConfirmDialog.js";
import { api } from "../api.js";
import { uploadSizeError } from "../lib/uploads.js";
import { useAuthUrl, useAuthUrls } from "../lib/useAuthUrl.js";
import { shortcutTitle } from "../lib/keyboardShortcuts.js";
import { useI18n } from "../lib/i18n.js";
import { useReminders } from "./Reminders.js";

const icon = (Icon) => () => <Icon size={22} strokeWidth={2} />;
const ITEMS = [
  { key: "home", label: "Home", shortcutId: "go-home", Icon: icon(HomeIcon) },
  { key: "dms", label: "DMs", shortcutId: "go-dms", Icon: icon(MessageSquareTextIcon) },
  { key: "activity", label: "Activity", shortcutId: "go-activity", Icon: icon(ActivityIcon) },
  { key: "saved", label: "Saved", shortcutId: "go-saved", Icon: icon(BookmarkIcon) },
  { key: "calendar", Icon: icon(CalendarDaysIcon) },
];

function railNameFontSize(name) {
  const longestWord = Math.max(...String(name || "").split(/\s+/).map((word) => Array.from(word).length), 1);
  return Math.max(6, Math.min(12, 68 / (longestWord * 0.66)));
}

export default function LeftRail({ view, onSelect, onBrowseChannels, onOpenGroups, badges = {}, user, workspace, workspaceLoading = false, onLogout, onUpdated, customEmojis = [], latestActivity }) {
  const { t } = useI18n();
  const reminderState = useReminders();
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarDialogOpen, setAvatarDialogOpen] = useState(false);
  const [displayNameDialogOpen, setDisplayNameDialogOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef(null);
  const railRef = useRef(null);
  const railTopRef = useRef(null);
  const overflowProbeRef = useRef(null);
  const [visibleOverflowCount, setVisibleOverflowCount] = useState(null);
  const workspaceLogoSrc = useAuthUrl(workspace?.logoUrl);
  const customEmojiUrls = useAuthUrls(customEmojis.map((emoji) => emoji.url));
  const brandReady = !workspaceLoading && (!workspace?.logoUrl || !!workspaceLogoSrc);
  const overflowActions = [
    onBrowseChannels ? { key: "browse", label: t("browseChannels"), Icon: CompassIcon, onClick: onBrowseChannels } : null,
    onOpenGroups ? { key: "groups", label: t("groups"), Icon: ContactRoundIcon, onClick: onOpenGroups } : null,
    { key: "reminders", label: t("reminders"), Icon: AlarmClockIcon, onClick: () => onSelect("reminders") },
  ].filter(Boolean);
  const visibleActions = overflowActions.slice(0, visibleOverflowCount ?? 0);
  const hiddenActions = visibleOverflowCount == null ? [] : overflowActions.slice(visibleOverflowCount);

  useEffect(() => {
    const rail = railRef.current;
    const railTop = railTopRef.current;
    if (!rail || !railTop) return undefined;

    const updateOverflow = () => {
      if (window.matchMedia("(max-width: 760px)").matches) {
        setVisibleOverflowCount(1);
        return;
      }
      const topRect = railTop.getBoundingClientRect();
      const railRect = rail.getBoundingClientRect();
      const accountRect = rail.querySelector(".rail-account")?.getBoundingClientRect();
      const railStyle = window.getComputedStyle(rail);
      const topStyle = window.getComputedStyle(railTop);
      const railContentBottom = railRect.bottom - parseFloat(railStyle.paddingBottom || "0");
      const bottom = accountRect ? Math.min(accountRect.top, railContentBottom) : railContentBottom;
      const availableHeight = Math.max(0, bottom - topRect.top);
      const fixedButtons = [...railTop.querySelectorAll(".rail-primary-item")];
      const fixedHeight = fixedButtons.reduce((sum, button) => sum + button.getBoundingClientRect().height
        + parseFloat(getComputedStyle(button).marginBottom), 0);
      const probeHeight = overflowProbeRef.current?.getBoundingClientRect().height || 44;
      const gap = parseFloat(topStyle.rowGap) || 0;
      const decorationHeight = parseFloat(topStyle.paddingTop) + parseFloat(topStyle.paddingBottom)
        + parseFloat(topStyle.borderTopWidth) + parseFloat(topStyle.borderBottomWidth);

      let fittingCount = 0;
      for (let count = overflowActions.length; count >= 0; count -= 1) {
        const needsMore = count < overflowActions.length;
        const itemCount = fixedButtons.length + count + (needsMore ? 1 : 0);
        const neededHeight = fixedHeight + probeHeight * (count + (needsMore ? 1 : 0))
          + gap * Math.max(0, itemCount - 1) + decorationHeight;
        if (neededHeight <= availableHeight) {
          fittingCount = count;
          break;
        }
      }
      setVisibleOverflowCount((current) => current === fittingCount ? current : fittingCount);
    };

    updateOverflow();
    const observer = new ResizeObserver(updateOverflow);
    observer.observe(rail);
    observer.observe(railTop);
    if (overflowProbeRef.current) observer.observe(overflowProbeRef.current);
    const account = rail.querySelector(".rail-account");
    if (account) observer.observe(account);
    window.addEventListener("resize", updateOverflow);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateOverflow);
    };
  }, [overflowActions.length]);

  useEffect(() => {
    if (!moreOpen) return undefined;
    const closeOnOutsidePointer = (event) => {
      if (!moreRef.current?.contains(event.target)) setMoreOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [moreOpen]);

  useEffect(() => {
    if (hiddenActions.length === 0) setMoreOpen(false);
  }, [hiddenActions.length]);

  function onAvatarFileSelected(file) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return;
    if (uploadSizeError([file], undefined, "Profile pictures")) return;
    setAvatarFile(file);
  }

  async function saveAvatar(file) {
    try {
      const { attachments } = await api.uploadFiles([file]);
      const { user: updated } = await api.updateProfile({ avatarKey: attachments[0].key });
      onUpdated?.(updated);
      setAvatarFile(null);
      setAvatarDialogOpen(false);
      setAvatarDialogOpen(false);
    } catch (error) {
      throw error;
    }
  }

  async function saveDisplayName(displayName) {
    const { user: updated } = await api.updateProfile({ displayName });
    onUpdated?.(updated);
    setDisplayNameDialogOpen(false);
  }

  const labels = { home: t("home"), dms: t("dms"), activity: t("activity"), saved: t("savedMessages"), calendar: t("calendar") };
  return (
    <nav className="rail" aria-label={t("primaryNavigation")} ref={railRef}>
      <div className={`rail-brand${brandReady ? " ready" : ""}`} aria-label={workspace?.name || "Echo"} data-testid="rail-brand">
        {workspaceLoading || (workspace?.logoUrl && !workspaceLogoSrc)
          ? <span className={`rail-brand-slot${workspace?.logoUrl ? " is-workspace-logo" : ""}`} aria-hidden="true" />
          : workspaceLogoSrc
          ? <img src={workspaceLogoSrc} width={38} height={38} className="echo-logo workspace-logo-mark" alt="" />
          : (
            <span className="rail-echo-mark">
              <img src={railLogo} width={44} height={44} className="echo-logo" alt="Echo" draggable={false} />
              <svg viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden="true">
                <path d="M3.7 23A16.6 16.6 0 0 1 23 3.7" />
                <path d="M32 8.5A16.6 16.6 0 0 1 17 36.3" />
              </svg>
            </span>
          )}
        {!workspaceLoading && workspace?.name && workspace.name !== "Echo" && <span className="rail-brand-name">{workspace.name}</span>}
      </div>
      <div className="rail-top" ref={railTopRef}>
        {ITEMS.map(({ key, shortcutId, Icon }) => {
          const label = labels[key];
          const count = badges[key] || 0;
          const isLatestReaction = key === "activity" && latestActivity?.kind === "reaction" && latestActivity.unread && latestActivity.emoji;
          const reactionEmoji = isLatestReaction
            ? customEmojis.find((emoji) => `:${emoji.name}:`.toLowerCase() === latestActivity.emoji.toLowerCase())
            : null;
          const reactionImage = reactionEmoji ? customEmojiUrls.get(reactionEmoji.url) : null;
          const activityStateLabel = isLatestReaction
            ? `${label}${count > 1 ? ` · ${count} unread items` : ""} · latest reaction ${latestActivity.emoji}`
            : label;
          return (
            <button
              key={key}
              type="button"
              className={`rail-item rail-primary-item rail-item-${key} ${view === key ? "active" : ""}`}
              data-testid={`rail-${key}`}
              aria-label={activityStateLabel}
              title={shortcutTitle(label, shortcutId)}
              aria-current={view === key ? "page" : undefined}
              onClick={() => onSelect(key)}
            >
                <span className="rail-icon" data-testid="rail-icon">
                  <Icon />
                  {(count > 0 || isLatestReaction) && (
                    isLatestReaction ? null : (
                      <span
                        className={`rail-badge ${key === "home" ? "dot" : ""}`}
                        data-testid={`rail-badge-${key}`}
                        aria-hidden="true"
                      >
                        {key === "home" ? null : count > 99 ? "99+" : count}
                      </span>
                    )
                  )}
                </span>
                {isLatestReaction && (
                  <span
                    className="rail-badge rail-badge-emoji"
                    data-testid={`rail-badge-${key}`}
                    aria-hidden="true"
                  >
                    {reactionImage ? <img className="custom-emoji" src={reactionImage} alt="" /> : latestActivity.emoji}
                  </span>
                )}
              </button>
          );
        })}
        {visibleActions.map(({ key, label, Icon, onClick }) => (
          <button
            key={key}
            type="button"
            className={`rail-item rail-overflow-action ${view === key ? "active" : ""}`}
            data-testid={`rail-${key}`}
            aria-label={label}
            title={label}
            aria-current={view === key ? "page" : undefined}
            onClick={onClick}
          >
            <span className="rail-icon"><Icon size={22} strokeWidth={2} aria-hidden="true" />
              {key === "reminders" && reminderState?.dueCount > 0 && <span className="rail-badge" data-testid="rail-badge-reminders" aria-hidden="true">{reminderState.dueCount > 99 ? "99+" : reminderState.dueCount}</span>}
            </span>
          </button>
        ))}
        {hiddenActions.length > 0 ? (
          <div className="rail-more-wrap" ref={moreRef}>
            <button type="button" className={`rail-item rail-more-trigger ${moreOpen ? "active" : ""}`} data-testid="sidebar-more" onClick={() => setMoreOpen((open) => !open)} title={t("moreWorkspaceOptions")} aria-label={t("moreWorkspaceOptions")} aria-expanded={moreOpen} aria-haspopup="menu">
              <span className="rail-icon"><MoreIcon />
                {reminderState?.dueCount > 0 && hiddenActions.some(action => action.key === "reminders") && <span className="rail-badge" data-testid="rail-badge-reminders" aria-hidden="true">{reminderState.dueCount > 99 ? "99+" : reminderState.dueCount}</span>}
              </span>
            </button>
            {moreOpen ? <>
              <div className="menu-overlay" onMouseDown={() => setMoreOpen(false)} />
              <div className="rail-more-menu" role="menu" aria-label={t("moreWorkspaceOptions")}>
                {hiddenActions.map(({ key, label, Icon, onClick }) => <button key={key} type="button" role="menuitem" data-testid={key === "browse" ? "more-browse-channels" : key === "groups" ? "open-groups" : "more-reminders"} onClick={() => { setMoreOpen(false); onClick(); }} aria-pressed={view === key}><Icon size={16} aria-hidden="true" /><span><strong>{label}{key === "reminders" && reminderState?.dueCount > 0 ? ` (${reminderState.dueCount})` : ""}</strong>{key !== "reminders" && <small>{key === "browse" ? t("findPublicChannels") : t("organizePeople")}</small>}</span></button>)}
              </div>
            </> : null}
          </div>
        ) : null}
      </div>
      {overflowActions.length > 0 ? (
        <div
          className="rail-item rail-overflow-probe"
          ref={overflowProbeRef}
          aria-hidden="true"
          style={{ position: "fixed", top: 0, left: -10000, visibility: "hidden", pointerEvents: "none" }}
        />
      ) : null}
      {user && (
        <div className="rail-account">
          <button
            type="button"
            className="rail-account-button"
            data-testid="rail-account"
            onClick={() => setAvatarDialogOpen(true)}
            title={t("updateProfilePicture")}
            aria-label={t("updateProfilePicture")}
          >
            <span className="avatar-wrap rail-account-avatar">
              <Avatar name={user.displayName} src={user.avatarUrl} size={36} />
              <span className="presence-dot online" title={t("active")} aria-label={t("active")} />
            </span>
          </button>
          <button
            type="button"
            className="rail-account-name-button"
            onClick={() => setDisplayNameDialogOpen(true)}
            title={t("updateDisplayName")}
            aria-label={t("updateDisplayName")}
          >
            <span className="rail-account-name" data-testid="rail-account-name" dir="auto" style={{ fontSize: `${railNameFontSize(user.displayName)}px` }}>{user.displayName}</span>
          </button>
          <div className="rail-account-actions">
            <button
              type="button"
              className={`rail-account-action rail-settings-action${view === "settings" ? " active" : ""}`}
              data-testid="rail-settings"
              onClick={() => onSelect("settings")}
              aria-current={view === "settings" ? "page" : undefined}
              title={shortcutTitle(t("settings"), "open-settings")}
              aria-label={t("settings")}
            >
              <SettingsIcon size={16} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              className="rail-account-action rail-signout"
              data-testid="rail-logout"
              onClick={() => setLogoutConfirmOpen(true)}
              title={t("signOut")}
              aria-label={t("signOut")}
            >
              <LeaveIcon />
            </button>
          </div>
        </div>
      )}
      {avatarDialogOpen && <ProfilePictureDialog file={avatarFile} currentSrc={user?.avatarUrl} onFileSelected={onAvatarFileSelected} onSave={saveAvatar} onClose={() => { setAvatarFile(null); setAvatarDialogOpen(false); }} />}
      {displayNameDialogOpen && <DisplayNameDialog value={user.displayName} onSave={saveDisplayName} onClose={() => setDisplayNameDialogOpen(false)} />}
      {logoutConfirmOpen && (
        <ConfirmDialog
          title={t("signOutQuestion")}
          message={t("signOutMessage")}
          confirmLabel={t("signOut")}
          danger
          className="sign-out-confirm-modal"
          onCancel={() => setLogoutConfirmOpen(false)}
          onConfirm={() => {
            setLogoutConfirmOpen(false);
            onLogout?.();
          }}
        />
      )}
    </nav>
  );
}
