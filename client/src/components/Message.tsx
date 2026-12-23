import HonorsNameMarker from "./HonorsNameMarker.js";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlarmClock as AlarmClockIcon, ArrowUpRight, ChartNoAxesColumnIncreasing, Check, WandSparkles, LoaderCircle } from "lucide-react";
import { api } from "../api.js";
import RetroBoard from "./RetroBoard.js";
import Avatar from "./Avatar.js";
import BirthdayStatus from "./BirthdayStatus.js";
import Attachments from "./Attachments.js";
import { useAuthUrl } from "../lib/useAuthUrl.js";
import { languageDirection } from "../lib/languages.js";
import { getSocket } from "../socket.js";
import { formatThreadDate, formatTime } from "../lib/time.js";
import { replyParticipantNames, visibleReplyParticipants } from "../lib/replyParticipants.js";
import { isEchoMessageLink, workspacePath } from "../lib/workspaceRoutes.js";
import { parseCardMarkup } from "../lib/cards.js";
import { decorateGroupMentions, displayGroupMentions } from "../lib/groupMentions.js";
import Card from "./Card.js";
import MessageQuestionnaire from "./MessageQuestionnaire.js";
import { useI18n } from "../lib/i18n.js";
import { useReminderActions } from "./Reminders.js";
import {
  ShareIcon, EmojiAddIcon, ReplyIcon, BookmarkIcon, PencilIcon, TrashIcon, PinIcon, CopyIcon, MoreIcon, QuoteIcon,
} from "./Icons.js";

// A "joined the channel" / "created this channel" log line.
export function SystemMessage({ m }) {
  const { t, language } = useI18n();
  const renamedChannel = String(m.body || "").match(/^renamed this channel to (#[^\s]+)$/);
  const systemKey = {
    "created this channel": "createdThisChannel",
    joined: "joinedChannel",
    "was added": "wasAdded",
    "was removed from the channel": "wasRemovedFromChannel",
  }[m.body] || (renamedChannel ? "renamedThisChannelTo" : null);
  const authorName = m.author?.displayName || t("someone");
  const systemBody = systemKey
    ? t(systemKey).replace("{channel}", renamedChannel?.[1] || "")
    : m.body;
  const hebrewSystemBody = language === "he"
    ? systemBody.replace("{name}", authorName)
    : systemBody;
  const usesHebrewNamePlacement = language === "he" && Boolean(systemKey);
  return (
    <div className="system-msg">
      <span className="system-text">
        {usesHebrewNamePlacement ? hebrewSystemBody : <><strong>{authorName}</strong> {hebrewSystemBody}</>}
      </span>
      <span className="system-time">{formatTime(m.createdAt)}</span>
    </div>
  );
}

// A single channel message: header, forwarded banner, body, attachments,
// reactions, thread indicator, hover actions, and the edit/delete menu. All
// behaviour is delegated to handlers passed by the parent.
function Message({
  m,
  channelId,
  channelType,
  threadRootId = null,
  grouped,
  highlighted,
  currentUserId,
  usersById,
  renderMarkdown,
  emojiMap,
  canJumpToForward,
  inThread, // inside a thread: hide the reply-count indicator + "reply in thread" action
  saved, // is this message saved/bookmarked by the current user?
  onToggleSave,
  editing, // the edit draft for this message, or null
  menuOpen,
  pickerOpen = false,
  onReact,
  onToggleReaction,
  onOpenThread,
  onSummarizeThread,
  onViewInChannel,
  onQuote,
  onForward,
  selectionMode = false,
  selectedForForward = false,
  onSelectForForward,
  onBeginForwardSelection,
  onJump,
  onToggleMenu,
  onCloseMenu,
  onStartEdit,
  onDelete,
  onEditChange,
  onEditSave,
  onEditCancel,
  onOpenProfile, // (idOrUsername) => open a user's profile card
  onOpenGroup, // ({ provider, id }) => open the group directory panel
  onOpenChannel, // (channelName) => open a public channel from a #tag
  showActions, // is this message's hover toolbar the active (only) one?
  onActivate, // mark this message as the active one (mouse entered it)
  onDeactivate, // hide the toolbar when leaving both the message and its portal
  onOpenLightbox, // (src, name) => open image in a side panel (when in thread)
  onTogglePin,
  onIssuePasswordHelp,
  onToast,
  canPin = true,
  canQuote = false,
  canInteract = true,
}) {
  const { t, language } = useI18n();
  const reminderActions = useReminderActions();
  const windowsPathLabel = window.echoDesktopConfig?.openWindowsPath ? t("openWindowsPath") : undefined;
  const direction = languageDirection(language);
  const isMine = m.author?.id === currentUserId;
  const forwardedOrigin = m.forwardedFrom
    ? (m.forwardedFrom.channelType === "dm"
      ? t("inDirectMessage")
      : t("inChannel").replace("{channel}", (m.forwardedFrom.channelName || "").replace(/^#/, "")))
    : "";
  // A forward is an immutable snapshot of the source message. Its sender may
  // delete their copy, but must not be able to alter the forwarded content.
  const canEdit = isMine && !m.forwardedFrom;
  const actionsVisible = showActions && !selectionMode;
  const [issuingPassword, setIssuingPassword] = useState(false);
  const [passwordActionError, setPasswordActionError] = useState("");
  const [surveyState, setSurveyState] = useState(m.survey || null);
  const [surveyVoting, setSurveyVoting] = useState(false);
  const [surveyVoteError, setSurveyVoteError] = useState("");
  const [messageActions, setMessageActions] = useState(m.actions || null);
  const [respondingAction, setRespondingAction] = useState("");
  const [actionError, setActionError] = useState("");
  const [questionnaireState, setQuestionnaireState] = useState(m.questionnaire || null);
  const [retroState, setRetroState] = useState(m.retro || null);
  const [menuPosition, setMenuPosition] = useState(null);
  const [linkAction, setLinkAction] = useState(null);
  const [actionsPosition, setActionsPosition] = useState(null);
  const messageRef = useRef(null);
  const actionsRef = useRef(null);
  const menuRef = useRef(null);
  const menuTriggerRef = useRef(null);
  const hoverLeaveTimerRef = useRef(null);
  const hoverGenerationRef = useRef(0);
  const menuOpenRef = useRef(menuOpen);
  const pickerOpenRef = useRef(pickerOpen);
  menuOpenRef.current = menuOpen;
  pickerOpenRef.current = pickerOpen;
  const mid = m.id;
  useEffect(() => setSurveyState(m.survey || null), [m.survey]);
  useEffect(() => setMessageActions(m.actions || null), [m.actions]);
  useEffect(() => setQuestionnaireState(m.questionnaire || null), [m.questionnaire]);
  useEffect(() => setRetroState(m.retro || null), [m.retro]);
  function voteSurvey(optionId) {
    const current = surveyState;
    if (!current) return;
    const selected = current.options.filter((option) => option.votes?.includes(currentUserId)).map((option) => option.id);
    const next = current.allowMultiple
      ? (selected.includes(optionId) ? selected.filter((id) => id !== optionId) : [...selected, optionId])
      : [optionId];
    setSurveyVoting(true);
    setSurveyVoteError("");
    getSocket().emit("survey:vote", { messageId: m.id, optionIds: next }, (res) => {
      setSurveyVoting(false);
      if (res?.survey) setSurveyState(res.survey);
      else if (res?.error) setSurveyVoteError(res.error);
    });
  }
  async function respondToAction(actionId, decision) {
    if (!messageActions || respondingAction) return;
    setRespondingAction(`${actionId}:${decision}`);
    setActionError("");
    try {
      const result = await api.respondToMessageAction(m.channelId, m.id, actionId, decision);
      if (result.actions) setMessageActions(result.actions);
    } catch (error) {
      setActionError(error.message || "Could not record this response.");
    } finally {
      setRespondingAction("");
    }
  }
  function activateMessage() {
    hoverGenerationRef.current += 1;
    if (hoverLeaveTimerRef.current) window.clearTimeout(hoverLeaveTimerRef.current);
    hoverLeaveTimerRef.current = null;
    messageRef.current?.classList.add("actions-hovered");
    onActivate?.();
  }

  function deactivateMessage(event) {
    if (menuOpen || pickerOpen) return;
    const related = event?.relatedTarget;
    if (related instanceof Element && related.closest("[data-message-actions]")) return;
    if (hoverLeaveTimerRef.current) window.clearTimeout(hoverLeaveTimerRef.current);
    const generation = hoverGenerationRef.current;
    hoverLeaveTimerRef.current = window.setTimeout(() => {
      hoverLeaveTimerRef.current = null;
      if (generation !== hoverGenerationRef.current) return;
      if (menuOpenRef.current || pickerOpenRef.current) return;
      if (document.querySelector("[data-message-actions]:hover")) return;
      messageRef.current?.classList.remove("actions-hovered");
      onDeactivate?.();
    }, 180);
  }

  useEffect(() => {
    if (menuOpen || pickerOpen) {
      messageRef.current?.classList.add("actions-hovered");
    } else if (!showActions) {
      messageRef.current?.classList.remove("actions-hovered");
    }
  }, [showActions, menuOpen, pickerOpen]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const focusTimer = window.setTimeout(() => menuRef.current?.querySelector("[role=menuitem]")?.focus(), 0);
    return () => window.clearTimeout(focusTimer);
  }, [menuOpen]);

  useEffect(() => () => {
    if (hoverLeaveTimerRef.current) window.clearTimeout(hoverLeaveTimerRef.current);
  }, []);

  // Messages carry an author snapshot, but profile changes arrive separately
  // over the realtime user:update event. Resolve the latest directory entry so
  // an already-open conversation updates without waiting for a new message.
  const author = usersById?.get(m.author?.id) || m.author;
  const replyNames = replyParticipantNames(m.replyParticipantIds, usersById);
  const cardMarkup = m.card ? null : parseCardMarkup(m.body);
  const messageCard = m.card || cardMarkup?.card;
  const messageBody = editing ? (
    <div className="msg-edit">
      <textarea
        className="msg-edit-input"
        data-testid="message-edit-input"
        value={editing.draft}
        autoFocus
        rows={Math.min(8, editing.draft.split("\n").length + 1)}
        onChange={(e) => onEditChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            onEditSave();
          } else if (e.key === "Escape") {
            onEditCancel();
          }
        }}
      />
      <div className="msg-edit-actions" data-testid="message-edit-actions">
        <button type="button" className="btn-secondary" onClick={onEditCancel}>{t("cancel")}</button>
        <button type="button" className="btn-primary" disabled={!editing.draft.trim()} onClick={onEditSave}>{t("save")}</button>
      </div>
    </div>
  ) : (
    <div
      className="body markdown"
      data-testid="message-body"
      dir="auto"
      onClick={onBodyClick}
      onContextMenu={onBodyContextMenu}
    >
      {cardMarkup?.before && <div dangerouslySetInnerHTML={{ __html: renderMarkdown(cardMarkup.before, { windowsPathLabel }) }} />}
      {!cardMarkup && m.body && <div dangerouslySetInnerHTML={{ __html: decorateGroupMentions(renderMarkdown(displayGroupMentions(m.body, m.mentionedGroups), { mentionedChannels: m.mentionedChannels, workItems: m.workItems, windowsPathLabel }), m.mentionedGroups) }} />}
      {m.editedAt && <span className="edited-label"> ({t("edited")})</span>}
      {messageCard && <Card card={messageCard} usersById={usersById} />}
    </div>
  );

  const messageAttachments = m.attachments?.length > 0
    ? <Attachments attachments={m.attachments} onOpenLightbox={onOpenLightbox} sender={author} />
    : null;

  useLayoutEffect(() => {
    if (!actionsVisible) {
      setActionsPosition(null);
      return undefined;
    }
    const measure = () => {
      const message = messageRef.current;
      if (!message) return;
      const rect = message.getBoundingClientRect();
      const header = message.closest(".channel-view")?.querySelector(".channel-header")
        || message.closest(".thread-panel")?.querySelector(".thread-header");
      // Keep the toolbar attached to a message at the top of the viewport.
      // Allow a small overlap with the header so the toolbar does not get
      // pushed down over the message body when the message is partially cut.
      const topBoundary = header
        ? Math.max(8, header.getBoundingClientRect().bottom - 18)
        : 8;
      const toolbarHeight = 38;
      const toolbarWidth = actionsRef.current?.getBoundingClientRect().width || 180;
      const isRtl = document.documentElement.dataset.interfaceDirection === "rtl";
      setActionsPosition({
        top: Math.min(
          Math.max(rect.top - 20, topBoundary),
          Math.max(topBoundary, window.innerHeight - toolbarHeight - 8)
        ),
        ...(isRtl
          ? { left: Math.min(Math.max(8, rect.left + 18), window.innerWidth - toolbarWidth - 8), right: "auto" }
          : { right: window.innerWidth - rect.right + 18, left: "auto" }),
      });
    };
    const frame = requestAnimationFrame(measure);
    const scrollViewport = messageRef.current?.closest(".messages, .thread-body");
    window.addEventListener("resize", measure);
    scrollViewport?.addEventListener("scroll", measure, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      scrollViewport?.removeEventListener("scroll", measure);
    };
  }, [actionsVisible]);

  useLayoutEffect(() => {
    if (!menuOpen) {
      setMenuPosition(null);
      return undefined;
    }
    const measure = () => {
      const menu = menuRef.current;
      const trigger = menuTriggerRef.current;
      if (!menu || !trigger) return;
      const triggerRect = trigger.getBoundingClientRect();
      const menuRect = menu.getBoundingClientRect();
      const padding = 8;
      const gap = 6;
      const isRtl = document.documentElement.dataset.interfaceDirection === "rtl";
      const left = isRtl
        ? Math.min(Math.max(padding, triggerRect.left), window.innerWidth - menuRect.width - padding)
        : Math.min(
          Math.max(padding, triggerRect.right - menuRect.width),
          window.innerWidth - menuRect.width - padding
        );
      setMenuPosition({
        top: Math.max(padding, Math.min(triggerRect.bottom + gap, window.innerHeight - menuRect.height - padding)),
        left,
      });
    };
    const frame = requestAnimationFrame(measure);
    const scrollViewport = menuTriggerRef.current?.closest(".messages, .thread-body");
    window.addEventListener("resize", measure);
    scrollViewport?.addEventListener("scroll", measure, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      scrollViewport?.removeEventListener("scroll", measure);
    };
  }, [menuOpen]);

  function onMessageMenuKeyDown(event) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = Array.from(menuRef.current?.querySelectorAll("[role=menuitem]") || []);
    const currentIndex = items.indexOf(document.activeElement);
    if (currentIndex < 0 || items.length === 0) return;
    event.preventDefault();
    const direction = event.key === "ArrowDown" ? 1 : -1;
    items[(currentIndex + direction + items.length) % items.length]?.focus();
  }

  // Open a profile when an @mention pill in the rendered body is clicked.
  function onBodyClick(e) {
    const windowsPath = e.target.closest?.("a[data-windows-path]");
    if (windowsPath && window.echoDesktopConfig?.openWindowsPath) {
      e.preventDefault();
      e.stopPropagation();
      const showError = () => onToast?.({ message: t("openWindowsPathFailed"), tone: "error" });
      void window.echoDesktopConfig.openWindowsPath(decodeURIComponent(windowsPath.dataset.windowsPath)).then((result) => {
        if (!result.ok) showError();
      }, showError);
      return;
    }
    const groupPill = e.target.closest?.(".mention--group[data-group-id]");
    if (groupPill) {
      e.preventDefault();
      const groupRef = { provider: groupPill.dataset.groupProvider || "rhsso", id: groupPill.dataset.groupId };
      api.listGroups().then(({ groups = [] }) => {
        const exists = groups.some((group) => String(group.id) === String(groupRef.id));
        if (!exists) {
          onToast?.({ message: t("groupUnavailableError"), tone: "error" });
          return;
        }
        onOpenGroup?.(groupRef);
      }).catch(() => onOpenGroup?.(groupRef));
      return;
    }
    const channelTag = e.target.closest?.(".channel-tag[data-channel-tag]");
    if (channelTag) {
      e.preventDefault();
      onOpenChannel?.(channelTag.dataset.channelId || channelTag.dataset.channelTag);
      return;
    }
    const pill = e.target.closest?.(".mention[data-mention]");
    if (pill) {
      e.preventDefault();
      onOpenProfile?.(pill.dataset.mention);
    }
  }

  function onBodyContextMenu(e) {
    const link = e.target.closest?.("a[href]");
    if (!link || link.hasAttribute("data-windows-path")) return;
    e.preventDefault();
    const menuWidth = 176;
    const menuHeight = 94;
    setLinkAction({
      href: link.href,
      sameTab: isEchoMessageLink(link.href),
      top: Math.min(Math.max(8, e.clientY), window.innerHeight - menuHeight - 8),
      left: Math.min(Math.max(8, e.clientX), window.innerWidth - menuWidth - 8),
    });
  }

  async function copyText(text, onSuccess = () => {}) {
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      onSuccess();
    } catch {
      // Clipboard access can be unavailable in insecure or embedded contexts.
    }
  }

  function copyMessage() {
    copyText(String(m.body || ""), () => onToast?.(t("messageCopied")));
  }

  function copyMessageLink() {
    const path = workspacePath({
      view: channelType === "dm" ? "dms" : "home",
      convId: channelId,
      convType: channelType,
      messageId: m.id,
      threadId: threadRootId,
    });
    const url = new URL(path, window.location.origin);
    copyText(url.toString(), () => onToast?.(t("messageLinkCopied")));
  }

  async function issuePasswordAndReply() {
    if (!onIssuePasswordHelp || issuingPassword) return;
    setIssuingPassword(true);
    setPasswordActionError("");
    try {
      await onIssuePasswordHelp();
    } catch (error) {
      setPasswordActionError(error.message);
    } finally {
      setIssuingPassword(false);
    }
  }

  return (
    <div
      className={`message ${grouped ? "grouped" : ""} ${highlighted ? "flash" : ""} ${menuOpen ? "menu-open" : ""} ${pickerOpen ? "reaction-open" : ""}`}
      ref={messageRef}
      data-mid={m.id}
      data-testid={`message-${mid}`}
      tabIndex={0}
              aria-label={`${t("messageFrom")} ${m.author?.displayName || t("unknownSender")}`}
      onFocus={activateMessage}
      onKeyDown={(event) => {
        if (event.currentTarget !== event.target || event.key !== "Enter" || !actionsVisible) return;
        event.preventDefault();
        window.setTimeout(() => actionsRef.current?.querySelector("button")?.focus(), 0);
      }}
      onMouseDown={(event) => {
        if (event.target.closest?.("button, a, [data-message-actions]")) return;
        activateMessage();
      }}
      onMouseEnter={activateMessage}
      onClick={(event) => {
        const shiftOnly = event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey;
        if (selectionMode && (event.ctrlKey || event.altKey || event.metaKey)) return;
        if (shiftOnly && !selectionMode) {
          event.preventDefault();
          onBeginForwardSelection?.();
          return;
        }
        if (shiftOnly || selectionMode) {
          if (event.target.closest?.("button, a, [data-message-actions]")) return;
          event.preventDefault();
          onSelectForForward?.();
          return;
        }
        if (!window.matchMedia("(max-width: 760px)").matches) return;
        if (event.target.closest?.("button, a, [data-message-actions]")) return;
          activateMessage();
      }}
      onMouseLeave={(event) => {
        if (window.matchMedia("(max-width: 760px)").matches) return;
        if (menuOpen) return;
        const related = event.relatedTarget;
        if (!(related instanceof Node) || !actionsRef.current?.contains(related)) {
          deactivateMessage(event);
        }
      }}
    >
      {selectionMode && <button type="button" className={`message-forward-select${selectedForForward ? " is-selected" : ""}`} aria-label={selectedForForward ? "Deselect message" : "Select message"} aria-pressed={selectedForForward} onClick={onSelectForForward}>{selectedForForward && <Check size={14} strokeWidth={2.5} />}</button>}
      <div className="avatar-slot">
        {!grouped && (
          <button
            type="button"
            className="avatar-btn"
            data-testid={`message-${mid}-avatar`}
            title={t("viewProfile")}
            onClick={() => m.author?.id && onOpenProfile?.(m.author.id)}
          >
            <Avatar name={author?.displayName || "?"} src={author?.avatarUrl} size={36} />
          </button>
        )}
      </div>

      <div className="content">
        {m.pinnedAt && (
          <div className="pinned-indicator">
            <PinIcon /> {t("pinned")}
          </div>
        )}
        {!grouped && (
          <div className="meta">
            <button
              type="button"
              className="author author-btn interactive-name"
              data-testid={`message-${mid}-author`}
              dir="auto"
              onClick={() => m.author?.id && onOpenProfile?.(m.author.id)}
            >
              {author?.displayName || "unknown"}
              <BirthdayStatus birthday={author?.birthday} />
              <HonorsNameMarker userId={m.author?.id} />
            </button>
            <span className="time">{inThread ? `${formatThreadDate(m.createdAt)} ${t("at")} ` : ""}{formatTime(m.createdAt)}</span>
          </div>
        )}

        {m.broadcastToChannel && (
          <div className="broadcast-reply-label">
            <span>{t("replySentToChannel")}</span>
            {inThread ? (
              <button
                type="button"
                className="broadcast-reply-thread-link"
                data-testid={`message-${mid}-view-in-channel`}
                aria-label={t("viewInChannel")}
                onClick={() => onViewInChannel?.()}
              >
                <span aria-hidden="true"><ArrowUpRight size={16} strokeWidth={1.7} /></span>
                <span>{t("viewInChannel")}</span>
              </button>
            ) : (
              <button
                type="button"
                className="broadcast-reply-thread-link"
                data-testid={`message-${mid}-view-thread`}
                aria-label={t("viewThread")}
                onClick={() => onOpenThread?.()}
              >
                <span aria-hidden="true"><ReplyIcon /></span>
                <span>{t("viewThread")}</span>
              </button>
            )}
          </div>
        )}

        {m.forwardNote && (
          <div className="forward-note markdown" dir="auto">
            <div dangerouslySetInnerHTML={{ __html: renderMarkdown(m.forwardNote) }} />
          </div>
        )}

        {m.forwardedFrom ? (
          <>
            <div className="forwarded-message-card">
              <div className="forwarded-label">
                <ShareIcon />
                <Avatar name={m.forwardedFrom.authorName || "unknown"} src={m.forwardedFrom.authorAvatarUrl || null} size={28} />
                  <span>
                    <span className="forwarded-card-origin">
                    <strong className="forwarded-original-author">{m.forwardedFrom.authorName}</strong> {forwardedOrigin}
                    </span>
                  </span>
                {m.forwardedFrom.messageId && (canJumpToForward?.(m.forwardedFrom) ? (
                  <button type="button" className="forwarded-link" onClick={(event) => { event.currentTarget.blur(); onJump?.(m.forwardedFrom); }}>
                    <span>{t("viewOriginal")}</span>
                    <ArrowUpRight aria-hidden="true" />
                  </button>
                ) : m.forwardedFrom.channelType === "public" ? (
                  <span className="forwarded-noaccess" title={t("originalNotAccessible")}>{t("originalNotAccessible")}</span>
                ) : null)}
              </div>
              <div className="forwarded-message-label">{t("forwardedMessage")}</div>
              {m.retro ? <RetroBoard canInteract={canInteract} messageId={m.id} retro={m.retro} usersById={usersById} currentUserId={currentUserId} creatorId={m.author?.id} /> : messageBody}
              {messageAttachments}
            </div>
          </>
        ) : (
          <>
            {!surveyState && !retroState && messageBody}
            {surveyState && (
              <div className="survey-card" data-testid={`survey-${m.id}`} aria-label={t("survey")}>
                {(() => {
                  const totalVotes = surveyState.options.reduce((sum, option) => sum + (option.voteCount ?? option.votes?.length ?? 0), 0);
                  return (
                    <>
                      <div className="survey-card-header">
                        <span className="survey-card-badge"><ChartNoAxesColumnIncreasing size={15} strokeWidth={2.2} /> {t("survey")}</span>
                        <span className="survey-card-meta">{t(totalVotes === 1 ? "surveyVoteCountOne" : "surveyVoteCountMany").replace("{count}", String(totalVotes))}</span>
                      </div>
                      <strong className="survey-question">{surveyState.question}</strong>
                <div className="survey-options">
                  {surveyState.options.map((option) => {
                    const selected = option.votes?.includes(currentUserId);
                    const count = option.voteCount ?? option.votes?.length ?? 0;
                    const percentage = totalVotes ? Math.round((count / totalVotes) * 100) : 0;
                    return (
                      <button type="button" key={option.id} className={`survey-option${selected ? " selected" : ""}`} data-testid={`survey-option-${option.id}`} aria-pressed={selected} disabled={surveyVoting || !canInteract} onClick={() => canInteract && voteSurvey(option.id)}>
                        <span className="survey-option-progress" style={{ width: `${percentage}%` }} aria-hidden="true" />
                        <span className="survey-option-content">
                          <span className="survey-option-check">{selected && <Check size={14} strokeWidth={3} />}</span>
                          <span className="survey-option-label">{option.label}</span>
                          <span className="survey-option-count">{percentage}% <span className="survey-option-count-detail">({count})</span></span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="survey-card-footer">
                  <span>{surveyState.allowMultiple ? t("surveySelectMultiple") : t("surveySelectOne")}</span>
                  {surveyVoting && <LoaderCircle className="survey-spinner" size={14} aria-label={t("savingVote")} />}
                </div>
                {surveyVoteError && <span className="survey-error" role="alert">{surveyVoteError}</span>}
                    </>
                  );
                })()}
              </div>
            )}
            {retroState && <RetroBoard canInteract={canInteract} messageId={m.id} retro={retroState} usersById={usersById} currentUserId={currentUserId} creatorId={m.author?.id} />}
            {messageAttachments}
            {messageActions?.items?.length > 0 && (
              <div className="message-action-request" data-testid={`message-actions-${m.id}`}>
                {messageActions.items.map((item) => (
                  <div className="message-action-item" key={item.id}>
                    <div className="message-action-copy">
                      <strong>{item.label}</strong>
                      {item.details && <span>{item.details}</span>}
                    </div>
                    <div className="message-action-buttons">
                      <button type="button" className={`message-action-button message-action-approve${item.response?.value === "approved" ? " is-selected" : ""}`} aria-label={`${item.buttonLabel || "Approve"}: ${item.label}${item.response?.value === "approved" ? ` — approved by ${item.response.displayName}` : ""}`} aria-pressed={item.response?.value === "approved"} disabled={!canInteract || !!respondingAction || !!item.response} onClick={() => respondToAction(item.id, "approved")}>{respondingAction === `${item.id}:approved` ? "Saving…" : item.buttonLabel || "Approve"}</button>
                      <button type="button" className={`message-action-button message-action-decline${item.response?.value === "declined" ? " is-selected" : ""}`} aria-label={`${item.declineButtonLabel || "Decline"}: ${item.label}${item.response?.value === "declined" ? ` — declined by ${item.response.displayName}` : ""}`} aria-pressed={item.response?.value === "declined"} disabled={!canInteract || !!respondingAction || !!item.response} onClick={() => respondToAction(item.id, "declined")}>{respondingAction === `${item.id}:declined` ? "Saving…" : item.declineButtonLabel || "Decline"}</button>
                    </div>
                  </div>
                ))}
                {actionError && <span className="message-action-error" role="alert">{actionError}</span>}
              </div>
            )}
            {questionnaireState?.questions?.length > 0 && <MessageQuestionnaire channelId={m.channelId} messageId={m.id} questionnaire={questionnaireState} currentUserId={currentUserId} canInteract={canInteract} onQuestionnaireChange={setQuestionnaireState} />}
          </>
        )}

        {m.passwordHelpRequest && usersById?.get(currentUserId)?.isAdmin && (
          <div className="password-help-action">
            {m.passwordHelpRequest.status === "issued" ? (
              <span className="password-help-issued">{t("oneTimePasswordIssued")}</span>
            ) : (
              <button
                type="button"
                className="btn-primary"
                data-testid={`message-${mid}-issue-password`}
                disabled={issuingPassword || m.passwordHelpRequest.status === "issuing"}
                onClick={issuePasswordAndReply}
              >
                {issuingPassword || m.passwordHelpRequest.status === "issuing"
                  ? t("issuing")
                  : t("issueOtpAndReply").replace("{username}", m.passwordHelpRequest.username)}
              </button>
            )}
            {passwordActionError && <span className="error small">{passwordActionError}</span>}
          </div>
        )}

        {(m.reactions?.length > 0 || (!inThread && m.replyCount > 0)) && (
          <div className="message-engagement">
            {m.reactions?.length > 0 && (
              <div className="reactions" aria-label={t("messageReactions")}>
                {m.reactions.map((r) => {
                  const mine = r.users.includes(currentUserId);
                  const tip = reactionTip(r.users, usersById, currentUserId, r.emoji, t);
                  return (
                    <button
                      type="button"
                      key={r.emoji}
                      className={`reaction ${mine ? "mine" : ""}`}
                      data-testid={`message-${mid}-reaction-${String(r.emoji).replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`}
                      aria-label={`${tip}. ${mine ? t("remove") : t("add")} this reaction`}
                      aria-pressed={mine}
                      disabled={!canInteract}
                      onClick={() => canInteract && onToggleReaction?.(r.emoji)}
                      data-tip={tip}
                    >
                      <span className="reaction-emoji">
                        <EmojiValue value={r.emoji} emojiMap={emojiMap} />
                      </span>
                      <span className="reaction-count">{r.users.length}</span>
                    </button>
                  );
                })}
                {canInteract && <button
                  type="button"
                  className="reaction add react-toggle"
                  data-testid={`message-${mid}-add-reaction`}
                  aria-label={t("addReaction")}
                  title={t("addReaction")}
                  onClick={onReact}
                >
                  <EmojiAddIcon />
                </button>}
              </div>
            )}

            {!inThread && m.replyCount > 0 && (
              <button
                type="button"
                className="thread-indicator"
                data-testid={`message-${mid}-reply-count`}
                aria-label={`${t("openThreadWithCount").replace("{count}", String(m.replyCount))}${replyNames ? ` ${t("fromPeople").replace("{names}", replyNames)}` : ""}`}
                onClick={onOpenThread}
              >
                <span className="thread-participants" aria-hidden="true">
                  {visibleReplyParticipants(m.replyParticipantIds).map((id) => {
                    const participant = usersById?.get(id);
                    return (
                      <span className="thread-participant-avatar" key={id}>
                        <Avatar
                          name={participant?.displayName || "?"}
                          src={participant?.avatarUrl}
                          size={20}
                          initialsOnly
                          fallbackIcon
                        />
                      </span>
                    );
                  })}
                </span>
                <span className="thread-reply-link" dir={direction}>
                  {m.replyCount === 1 ? t("oneReply") : t("replyCount").replace("{count}", String(m.replyCount))}
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {!selectionMode && actionsVisible && createPortal(
        <div
          ref={actionsRef}
          className="msg-actions visible"
          data-message-actions="true"
          data-testid={`message-${mid}-actions`}
          style={actionsPosition ? {
            position: "fixed",
            top: actionsPosition.top,
            left: actionsPosition.left,
            right: actionsPosition.right,
          } : { visibility: "hidden" }}
          onMouseEnter={activateMessage}
          onMouseLeave={(event) => {
            if (menuOpen || pickerOpen) return;
            const related = event.relatedTarget;
            if (related instanceof Node && messageRef.current?.contains(related)) return;
            deactivateMessage(event);
          }}
        >
          {canInteract && <button
            className="react-toggle"
            data-testid={`message-${mid}-add-reaction-action`}
            aria-label={t("addReaction")}
            title={t("addReaction")}
            onMouseEnter={activateMessage}
            onMouseOver={activateMessage}
            onClick={(event) => {
              activateMessage();
              onReact(event);
            }}
          >
            <EmojiAddIcon />
          </button>}
          {!inThread && (
            <button data-testid={`message-${mid}-reply`} aria-label={t("replyInThread")} title={t("replyInThread")} onMouseEnter={activateMessage} onMouseOver={activateMessage} onClick={onOpenThread}>
              <ReplyIcon />
            </button>
          )}
          {canQuote && (
            <button data-testid={`message-${mid}-quote`} aria-label={t("quoteMessage")} title={t("quoteMessage")} onMouseEnter={activateMessage} onMouseOver={activateMessage} onClick={onQuote}>
              <QuoteIcon />
            </button>
          )}
          <button data-testid={`message-${mid}-forward`} aria-label={t("forwardMessage")} title={t("forwardMessage")} onMouseEnter={activateMessage} onMouseOver={activateMessage} onClick={onForward}>
            <ShareIcon />
          </button>
          {!inThread && !m.parentId && m.replyCount > 0 && onSummarizeThread && (
            <button data-testid={`message-${mid}-summarize-thread`} aria-label={t("summarizeThread")} title={t("summarizeThread")} onMouseEnter={activateMessage} onMouseOver={activateMessage} onClick={onSummarizeThread}>
              <WandSparkles size={16} strokeWidth={1.8} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            data-testid={`message-${mid}-more`}
            title={t("moreMessageActions")}
            aria-label={t("moreMessageActions")}
            aria-expanded={menuOpen}
            className={`message-more-action${menuOpen ? " active" : ""}`}
            onMouseEnter={activateMessage}
            onMouseOver={activateMessage}
            onClick={onToggleMenu}
            ref={menuTriggerRef}
          >
            <MoreIcon />
          </button>
        </div>,
        document.body
      )}

      {!selectionMode && linkAction && createPortal(
        <>
          <div className="menu-overlay" onMouseDown={() => setLinkAction(null)} />
          <div
            className="msg-menu menu-fixed"
            dir={document.documentElement.dataset.interfaceDirection || undefined}
            data-testid={`message-${mid}-link-menu`}
            role="menu"
            aria-label={t("linkActions")}
            style={{
              position: "fixed",
              top: linkAction.top,
              left: Math.max(8, linkAction.left),
              right: "auto",
            }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              role="menuitem"
              data-testid={`message-${mid}-copy-link`}
              onClick={() => {
                copyText(linkAction.href, () => onToast?.(t("linkCopied")));
                setLinkAction(null);
              }}
            >
              <CopyIcon /> {t("copyLink")}
            </button>
            <a
              className="message-link-open"
              role="menuitem"
              href={linkAction.href}
              target={linkAction.sameTab ? undefined : "_blank"}
              rel={linkAction.sameTab ? undefined : "noopener noreferrer"}
              onClick={() => setLinkAction(null)}
            >
              <ShareIcon /> {t("openLink")}
            </a>
          </div>
        </>,
        document.body
      )}

      {!selectionMode && menuOpen && createPortal(
        <>
          <div className="menu-overlay" onMouseDown={onCloseMenu} />
          <div
            ref={menuRef}
            className="msg-menu menu-fixed"
            dir={document.documentElement.dataset.interfaceDirection || undefined}
            style={menuPosition || { visibility: "hidden" }}
            role="menu"
            aria-label={t("messageActions")}
            onKeyDown={onMessageMenuKeyDown}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button type="button" role="menuitem" data-testid={`message-${mid}-copy`} onClick={() => { copyMessage(); onCloseMenu(); }}>
              <CopyIcon /> {t("copyMessage")}
            </button>
            <button type="button" role="menuitem" data-testid={`message-${mid}-copy-message-link`} onClick={() => { copyMessageLink(); onCloseMenu(); }}>
              <CopyIcon /> {t("copyMessageLink")}
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid={`message-${mid}-save`}
              className={saved ? "active" : ""}
                onClick={() => {
                  onToggleSave();
                  onToast?.(saved ? t("removedFromSaved") : t("savedForLater"));
                  onCloseMenu();
                }}
            >
              <BookmarkIcon /> {saved ? t("removeFromSaved") : t("saveForLater")}
            </button>
            {reminderActions && <button type="button" role="menuitem" data-testid={`message-${mid}-remind`} onClick={() => { reminderActions.schedule(m); onCloseMenu(); }}>
              <AlarmClockIcon size={16} aria-hidden="true" /> {t("remindMe")}
            </button>}
            {onBeginForwardSelection && <button type="button" role="menuitem" onClick={() => { onBeginForwardSelection(); onCloseMenu(); }}>Select messages to forward</button>}
            {canPin && (
              <button
                type="button"
                role="menuitem"
                data-testid={`message-${mid}-pin`}
                className={m.pinnedAt ? "active" : ""}
                onClick={() => { onTogglePin(); onCloseMenu(); }}
              >
                <PinIcon /> {m.pinnedAt ? t("unpinMessage") : t("pinMessage")}
              </button>
            )}
            {isMine && canInteract && (
              <>
                {canEdit && (
                  <button type="button" role="menuitem" data-testid={`message-${mid}-edit`} onClick={() => { onStartEdit(); onCloseMenu(); }}>
                    <PencilIcon /> {t("editMessage")}
                  </button>
                )}
                <button type="button" role="menuitem" data-testid={`message-${mid}-delete`} className="danger" onClick={() => { onDelete(); onCloseMenu(); }}>
                  <TrashIcon /> {t("deleteMessage")}
                </button>
              </>
            )}
          </div>
        </>,
        document.body
      )}
    </div>
  );
}

export default memo(Message, areMessagePropsEqual);

function areMessagePropsEqual(prev, next) {
  return (
    prev.m === next.m &&
    prev.channelId === next.channelId &&
    prev.channelType === next.channelType &&
    prev.threadRootId === next.threadRootId &&
    prev.grouped === next.grouped &&
    prev.highlighted === next.highlighted &&
    prev.currentUserId === next.currentUserId &&
    prev.usersById === next.usersById &&
    prev.renderMarkdown === next.renderMarkdown &&
    prev.emojiMap === next.emojiMap &&
    prev.canJumpToForward === next.canJumpToForward &&
    prev.inThread === next.inThread &&
    prev.saved === next.saved &&
    prev.editing === next.editing &&
    prev.menuOpen === next.menuOpen &&
    prev.pickerOpen === next.pickerOpen &&
    prev.showActions === next.showActions
    && prev.selectionMode === next.selectionMode
    && prev.selectedForForward === next.selectedForForward
  );
}

// "Who reacted" text, e.g. "Alice, Bob and you reacted with 🎉".
function reactionTip(userIds = [], usersById, currentUserId, emoji, t) {
  const byId = usersById || new Map();
  const others = [];
  let includesMe = false;
  for (const id of userIds) {
    if (id === currentUserId) includesMe = true;
    else others.push(byId.get(id)?.displayName || "Someone");
  }
  if (includesMe && others.length === 0) return t("youReactedWith").replace("{emoji}", emoji);
  if (includesMe) {
    if (others.length === 1) {
      return t("oneOtherReactedWithYou").replace("{name}", others[0]).replace("{emoji}", emoji);
    }
    const names = others.length === 1 ? others[0] : `${others.slice(0, -1).join(", ")} ${t("and")} ${others[others.length - 1]}`;
    return t("othersReactedWithYou").replace("{names}", names).replace("{emoji}", emoji);
  }
  const names = others;
  let who;
  if (names.length === 0) who = t("someone");
  else if (names.length === 1) who = names[0];
  else if (names.length === 2) who = `${names[0]} ${t("and")} ${names[1]}`;
  else who = `${names.slice(0, -1).join(", ")} ${t("and")} ${names[names.length - 1]}`;
  return t("reactionByWithEmoji").replace("{who}", who).replace("{emoji}", emoji);
}

// A reaction value: a native emoji char, or a custom-emoji image for a known
// ":shortcode:".
function EmojiValue({ value, emojiMap }) {
  const m = /^:([a-z0-9_+.-]+):$/i.exec(value || "");
  const url = m && emojiMap.get(m[1].toLowerCase());
  const authUrl = useAuthUrl(url);
  if (authUrl) return <img className="custom-emoji" src={authUrl} alt={value} />;
  return value;
}
