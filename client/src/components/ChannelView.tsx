import ChannelStarButton from "./ChannelStarButton.js";
import {
  Fragment,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isEditableTarget } from "../lib/keyboardShortcuts.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, getBackendUrl, getToken } from "../api.js";
import { getSocket } from "../socket.js";
import Avatar, { GroupAvatar } from "./Avatar.js";
import BirthdayStatus from "./BirthdayStatus.js";
import ReactionPicker from "./ReactionPicker.js";
import ThreadPanel from "./ThreadPanel.js";
import AppErrorBoundary from "./AppErrorBoundary.js";
import ThreadSummaryPanel from "./ThreadSummaryPanel.js";
import ForwardModal from "./ForwardModal.js";
import ChannelDetailsPanel from "./ChannelDetailsPanel.js";
import MembersPanel from "./MembersPanel.js";
import Message, { SystemMessage } from "./Message.js";
import { LightboxImage } from "./Attachments.js";
import Composer from "./Composer.js";
import { workItemLabel } from "../lib/workItemText.js";
import { ChannelOptionButton, CloseButton } from "./Button.js";
import { Input, InputShell } from "./Input.js";
import ConfirmDialog from "./ConfirmDialog.js";
import LeaveChannelDialog from "./LeaveChannelDialog.js";
import { PinIcon } from "./Icons.js";
import { formatDate, formatDayDivider, isDifferentDay } from "../lib/time.js";
import { shouldGroupWithPreviousMessage } from "../lib/messageGrouping.js";
import { appendReplyParticipant } from "../lib/replyParticipants.js";
import { formatSize } from "../lib/format.js";
import { useMarkdownRenderer } from "../lib/useMarkdownRenderer.js";
import { MoreHorizontal, ChevronsDownIcon, DownloadIcon, FileIcon, FileTextIcon, MessageSquareTextIcon, PaperclipIcon, SearchIcon, StarIcon, UserPlusIcon, UsersRoundIcon } from "lucide-react";
import { queryKeys } from "../lib/queryClient.js";
import { useI18n } from "../lib/i18n.js";
import ConversationNotificationButton from "./NotificationPreferences.js";
import AddGroupModal from "./AddGroupModal.js";

// Shimmering placeholder rows shown while a channel's history loads, so the
// pane has structure immediately instead of flashing an empty "say hello" state.
const SKELETON_WIDTHS = [62, 44, 78, 35, 70, 52, 66];
const MAX_DM_TITLE_CHARS = 48;

function truncateDmTitle(text) {
  const value = String(text || "");
  return value.length > MAX_DM_TITLE_CHARS
    ? value.slice(0, MAX_DM_TITLE_CHARS - 1) + "…"
    : value;
}

function MessagesSkeleton() {
  return (
    <div className="msg-skeletons" aria-hidden="true">
      {SKELETON_WIDTHS.map((w, i) => (
        <div className="sk-row" key={i}>
          <div className="sk-avatar skeleton" />
          <div className="sk-lines">
            <div className="sk-line sk-meta skeleton" />
            <div className="sk-line skeleton" style={{ width: `${w}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

const ChannelView = forwardRef(function ChannelView({
  channel,
  composerFocusRequest = 0,
  recoveryEpoch = 0,
  cachedMessages = null,
  initialScrollState = null,
  hasUnread = false,
  user,
  users = [],
  channels = [],
  forwardChannels = channels,
  dms = [],
  customEmojis = [],
  savedIds,
  onToggleSave,
  onCacheMessages,
  onRememberScroll,
  onScrollToBottomTargetConsumed,
  onOpenProfile,
  onOpenGroup,
  onOpenChannel,
  onFindChannels,
  onSearchInChannel,
  onOpenForwardedDm,
  isStarred = false,
  onToggleStarred,
  isChannelStarred = false,
  onToggleChannelStarred,
  jumpMessageId = null,
  scrollToBottomTarget = null,
  canJumpToForward,
  onJumpToMessage,
  onJumpConsumed,
  onAddCustomEmoji,
  onAddPeople,
  onRemoveMember,
  onPromoteManager,
  onLeave,
  onDeleteChannel,
  onChangeVisibility,
  onChannelUpdated,
  onToast,
  onDmsChanged,
  onJoin,
  onRead,
  onThreadRead,
  openThreadId = null,
  openThreadJumpMessageId = null,
  onThreadOpened,
  mode = "light",
}, ref) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const runtimeConfigQuery = useQuery({ queryKey: ["runtime-config"], queryFn: api.getRuntimeConfig, staleTime: 30000, refetchInterval: 30000 });
  const hasUsableCache = cachedMessages !== null && !hasUnread;
  const isMember = channel.type === "dm" || (channel.members || []).includes(user.id);
  const canPost = !channel.isArchived && isMember && (channel.type === "dm" || !channel.readOnly || channel.createdBy === user.id || (channel.managers || []).includes(user.id));
  const [messages, setMessages] = useState(() => hasUsableCache ? cachedMessages : []);
  const [error, setError] = useState(null);
  const [thread, setThread] = useState(null); // open thread root message, or null
  const [summaryRoot, setSummaryRoot] = useState(null);
  const [threadJumpTargetId, setThreadJumpTargetId] = useState(null);
  const [threadJumpRequestId, setThreadJumpRequestId] = useState(0);
  const [reactingTo, setReactingTo] = useState(null); // message id with the react picker open
  const [menuFor, setMenuFor] = useState(null); // message id with the "more" menu open
  const [actionsFor, setActionsFor] = useState(null); // message whose hover toolbar is shown (only one)
  const [editing, setEditing] = useState(null); // { id, draft } of the message being edited
  const [forwarding, setForwarding] = useState(null); // message being forwarded, or null
  const [forwardSelection, setForwardSelection] = useState(() => new Set());
  const [shiftHeld, setShiftHeld] = useState(false);
  const selectedMessages = messages.filter((message) => forwardSelection.has(message.id));
  const selectionMode = shiftHeld || forwardSelection.size > 0;
  useEffect(() => {
    const updateShiftOnlyState = (event: KeyboardEvent) => {
      setShiftHeld(event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
        && !isEditableTarget(event.target));
    };
    const onFocusIn = (event: FocusEvent) => {
      if (isEditableTarget(event.target)) setShiftHeld(false);
    };
    const onBlur = () => setShiftHeld(false);
    window.addEventListener("keydown", updateShiftOnlyState);
    window.addEventListener("keyup", updateShiftOnlyState);
    window.addEventListener("focusin", onFocusIn);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", updateShiftOnlyState);
      window.removeEventListener("keyup", updateShiftOnlyState);
      window.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
  function toggleForwardSelection(message) {
    setForwardSelection((current) => {
      const next = new Set(current);
      if (next.has(message.id)) next.delete(message.id);
      else next.add(message.id);
      return next;
    });
  }
  function clearForwardSelection() { setForwardSelection(new Set()); }
  function beginForwardSelection(message) {
    setForwarding(null);
    setForwardSelection(new Set([message.id]));
  }
  const [confirmDelete, setConfirmDelete] = useState(null); // message pending delete confirmation
  const [confirmLeave, setConfirmLeave] = useState(false); // leave-channel confirmation open?
  const [showDetails, setShowDetails] = useState(false); // channel details panel open?
  const [showMembers, setShowMembers] = useState(false); // members side panel open?
  const [showPinned, setShowPinned] = useState(false); // pinned messages panel open?
  const [pinnedMessages, setPinnedMessages] = useState([]); // cached pinned list
  const [showFiles, setShowFiles] = useState(false);
  const [files, setFiles] = useState([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState("");
  const showPinnedRef = useRef(false);
  const [firstUnreadId, setFirstUnreadId] = useState(null); // first message not yet seen
  const [highlightId, setHighlightId] = useState(null); // message highlighted after a jump
  const [historyReady, setHistoryReady] = useState(hasUsableCache); // is rendered history safe to position?
  const [typingUsers, setTypingUsers] = useState({}); // { userId: displayName } currently typing
  const [threadLightbox, setThreadLightbox] = useState(null); // { src, name } opened from thread
  const [loadingOlder, setLoadingOlder] = useState(false); // fetching older history (scroll-up)
  const [loading, setLoading] = useState(!hasUsableCache); // initial history fetch for this channel in flight
  const [newMessageCount, setNewMessageCount] = useState(0);
  const [showScrollToLatest, setShowScrollToLatest] = useState(false);
  const [roomJoined, setRoomJoined] = useState(false);

  const bottomRef = useRef(null);
  const scrollerRef = useRef(null); // the scrollable messages container
  const messagesInnerRef = useRef(null); // content wrapper used for resize-based auto-follow
  const composerRef = useRef(null); // main channel composer, for quote insertion

  useEffect(() => {
    if (!composerFocusRequest || thread) return undefined;
    const focusTimer = window.setTimeout(() => composerRef.current?.focus(), 0);
    return () => window.clearTimeout(focusTimer);
  }, [composerFocusRequest, thread]);
  const typingTimersRef = useRef({}); // per-user safety timers to clear stale typing
  const firstUnreadRef = useRef(null); // the "New messages" divider, for initial scroll
  const initialScrolledRef = useRef(false); // did we position the initial scroll yet?
  const prevLenRef = useRef(0); // message count last render (to detect appends)
  const hasMoreOlderRef = useRef(true); // is there older history left to load?
  const loadingOlderRef = useRef(false); // guard against overlapping older-history fetches
  const pendingPrependRef = useRef(null); // { prevHeight, prevTop } to restore scroll after a prepend
  const justPrependedRef = useRef(false); // last growth was a prepend (don't follow to bottom)
  const stickToBottomRef = useRef(true); // should later height changes keep us pinned to the bottom?
  const handledBottomScrollRequestRef = useRef(0); // last handled open-at-bottom request id
  const jumpingRef = useRef(false); // a jump scroll is in flight — pause scroll-up pagination
  const jumpSettleRef = useRef(null); // timer that re-enables pagination after a jump lands
  const latestScrollFrameRef = useRef(null);
  useEffect(() => {
    if (!historyReady || !isMember) return;
    const onVisibility = () => {
      if (!document.hidden) onRead?.(channel.id);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [channel.id, historyReady, isMember, onRead]);

  const unreadScrollAppliedRef = useRef(false); // did we already anchor the current unread divider?
  const suppressGrowFollowRef = useRef(true); // while true, don't auto-follow until initial positioning settles

  const renderMarkdown = useMarkdownRenderer(users, user.username, customEmojis, channels);
  const emojiMap = useMemo(
    () => new Map(customEmojis.map((e) => [e.name.toLowerCase(), e.url])),
    [customEmojis]
  );
  const usersById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const settleUnreadAnchor = useCallback(() => {
    clearTimeout(jumpSettleRef.current);
    jumpSettleRef.current = setTimeout(() => {
      jumpingRef.current = false;
      suppressGrowFollowRef.current = false;
    }, 500);
  }, []);
  const anchorUnreadDivider = useCallback(() => {
    const scroller = scrollerRef.current;
    const divider = firstUnreadRef.current;
    if (!scroller || !divider) return false;
    const dividerRect = divider.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    const delta = dividerRect.top - scrollerRect.top - 24;
    scroller.scrollTop = Math.max(0, scroller.scrollTop + delta);
    return true;
  }, []);
  const firstUnreadRefCallback = useCallback(
    (node) => {
      firstUnreadRef.current = node;
      if (
        !node ||
        loading ||
        !historyReady ||
        !firstUnreadId ||
        unreadScrollAppliedRef.current
      ) {
        return;
      }
      unreadScrollAppliedRef.current = true;
      jumpingRef.current = true;
      stickToBottomRef.current = false;
      requestAnimationFrame(() => {
        anchorUnreadDivider();
        settleUnreadAnchor();
      });
    },
    [anchorUnreadDivider, firstUnreadId, historyReady, loading, settleUnreadAnchor]
  );

  // Load history + subscribe to live messages whenever the active channel changes.
  useEffect(() => {
    let cancelled = false;
    setRoomJoined(false);
    const socket = getSocket();
    const myId = user.id;

    queryClient
      .fetchQuery({
        queryKey: queryKeys.messages(channel.id),
        queryFn: () => api.getMessages(channel.id),
        staleTime: hasUnread ? 0 : 30_000,
      })
      .then(({ messages, lastReadAt }) => {
        if (cancelled) return;
        setMessages(messages);
        onCacheMessages?.(channel.id, messages);
        // First message from someone else that arrived after we last read —
        // the channel will open scrolled to it (where we left off).
        const since = lastReadAt ? new Date(lastReadAt) : null;
        const firstUnread = since
          ? messages.find(
              (m) =>
                m.kind !== "system" &&
                m.author?.id !== user.id &&
                new Date(m.createdAt) > since
            )
          : null;
        setFirstUnreadId(firstUnread ? firstUnread.id : null);
        // Mark read only after we've captured the unread boundary.
        if (!document.hidden && isMember) onRead?.(channel.id);
      })
      .catch((err) => !cancelled && setError(err.message))
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
        setHistoryReady(true);
      });

    socket.emit("channel:join", channel.id, (result) => {
      if (!cancelled && result?.ok) setRoomJoined(true);
    });
    // Members (and DM participants) stay in their conversation rooms for the
    // whole session — they joined them on connect — so unread/notifications
    // keep working after navigating away. Only previews of non-member channels
    // get un-subscribed when closed.

    const updateTimelineForIncomingMessage = (msg) => {
      const scroller = scrollerRef.current;
      const authoredByMe = msg.author?.id === user.id;
      const atBottom = authoredByMe || (scroller
        ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120
        : stickToBottomRef.current);
      if (atBottom) stickToBottomRef.current = true;
      else {
        stickToBottomRef.current = false;
        setNewMessageCount((count) => count + 1);
      }
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    };

    const onNew = (msg) => {
      if (msg.channelId !== channel.id) return;
      if (msg.parentId) {
        // A thread reply: bump the parent's reply count (don't add to main list).
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msg.parentId
              ? {
                ...m,
                replyCount: (m.replyCount || 0) + 1,
                lastReplyAt: msg.createdAt,
                replyParticipantIds: appendReplyParticipant(m.replyParticipantIds, msg.author?.id),
              }
              : m
          )
        );
        if (msg.broadcastToChannel) {
          updateTimelineForIncomingMessage(msg);
        }
      } else {
        // Top-level messages and broadcast replies share the same timeline
        // scroll and new-message behavior.
        updateTimelineForIncomingMessage(msg);
        if (msg.attachments?.length) {
          setFiles((prev) => [
            ...msg.attachments.map((attachment) => ({
              ...attachment,
              id: `${msg.id}:${attachment.key}`,
              messageId: msg.id,
              createdAt: msg.createdAt,
              author: msg.author,
              parentId: msg.parentId || null,
            })),
            ...prev,
          ]);
        }
      }
      // Stay read while viewing. Thread replies aren't visible in the main
      // timeline, so channel replies remain separate Activity items. For DMs,
      // however, the conversation itself was being viewed and must not become
      // unread when we navigate away after a reply arrives.
      if ((!msg.parentId || msg.broadcastToChannel || channel.type === "dm") && msg.author?.id !== user.id) {
        if (!document.hidden) onRead?.(channel.id);
      }
    };
    socket.on("message:new", onNew);

    const onReaction = ({ messageId, reactions }) => {
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reactions } : m)));
    };
    socket.on("message:reaction", onReaction);

    const onSurvey = ({ messageId, survey }) => {
      if (!messageId || !survey) return;
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, survey } : m)));
      setPinnedMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, survey } : m)));
    };
    socket.on("message:survey", onSurvey);
    const onRetro = ({ messageId, retro }) => {
      if (!messageId || !retro) return;
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, retro } : m)));
      setPinnedMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, retro } : m)));
    };
    socket.on("message:retro", onRetro);

    const onUpdate = (u) => {
      if (u.channelId !== channel.id) return; // Only messages already in the timeline are updated.
      setMessages((prev) =>
        prev.map((m) => (m.id === u.id ? { ...m, ...u } : m))
      );
      setPinnedMessages((prev) => prev.map((m) => (m.id === u.id ? { ...m, ...u } : m)));
    };
    socket.on("message:update", onUpdate);

    const onPin = ({ messageId, channelId, pinnedAt, pinnedBy }) => {
      if (channelId !== channel.id) return;
      if (pinnedAt && showPinnedRef.current) {
        api.getPinned(channel.id).then(({ messages }) => setPinnedMessages(messages)).catch(() => {});
      }
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, pinnedAt, pinnedBy } : m))
      );
      setPinnedMessages((prev) => {
        if (pinnedAt) {
          // Add or update in pinned list
          const exists = prev.some((m) => m.id === messageId);
          if (exists) return prev.map((m) => (m.id === messageId ? { ...m, pinnedAt, pinnedBy } : m));
          return prev;
        } else {
          return prev.filter((m) => m.id !== messageId);
        }
      });
    };
    socket.on("message:pin", onPin);

    const onDeleted = ({ id, channelId, parentId }) => {
      if (channelId !== channel.id) return;
      if (parentId) {
        // A deleted thread reply: drop the parent's reply count.
        setMessages((prev) => {
          const next = prev.map((m) =>
            m.id === parentId ? { ...m, replyCount: Math.max(0, (m.replyCount || 0) - 1) } : m
          );
          onCacheMessages?.(channel.id, next);
          return next;
        });
      } else {
        setMessages((prev) => {
          const next = prev.filter((m) => m.id !== id);
          onCacheMessages?.(channel.id, next);
          return next;
        });
        setFiles((prev) => prev.filter((file) => file.messageId !== id));
        setThread((prev) => prev?.id === id ? { ...prev, deleted: true } : prev);
      }
    };
    socket.on("message:deleted", onDeleted);

    // Track who's typing — drop them on a "stop", or after a safety timeout in
    // case a stop event is lost.
    const timers = typingTimersRef.current;
    const dropTyping = (id) =>
      setTypingUsers((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    const onTyping = ({ channelId, typing, user }) => {
      if (channelId !== channel.id || !user || user.id === myId) return;
      clearTimeout(timers[user.id]);
      if (typing) {
        setTypingUsers((prev) => ({ ...prev, [user.id]: user.displayName }));
        timers[user.id] = setTimeout(() => dropTyping(user.id), 5000);
      } else {
        dropTyping(user.id);
      }
    };
    socket.on("typing", onTyping);

    return () => {
      cancelled = true;
      if (!isMember) socket.emit("channel:leave", channel.id);
      socket.off("message:new", onNew);
      socket.off("message:reaction", onReaction);
      socket.off("message:survey", onSurvey);
      socket.off("message:retro", onRetro);
      socket.off("message:update", onUpdate);
      socket.off("message:deleted", onDeleted);
      socket.off("message:pin", onPin);
      socket.off("typing", onTyping);
      Object.values(timers).forEach(clearTimeout);
    };
  }, [channel.id]);

  // Reconcile the active timeline after the socket has reconnected. Keeping
  // this separate from the channel-change effect preserves the open panels and
  // scroll state while filling any gap left by events missed during downtime.
  useEffect(() => {
    if (!recoveryEpoch) return;
    let cancelled = false;
    const socket = getSocket();
    socket.emit("channel:join", channel.id);
    queryClient
      .fetchQuery({
        queryKey: queryKeys.messages(channel.id),
        queryFn: () => api.getMessages(channel.id),
        staleTime: 0,
      })
      .then(({ messages }) => {
        if (cancelled) return;
        setMessages(messages);
        onCacheMessages?.(channel.id, messages);
        if (!document.hidden && isMember) onRead?.(channel.id);
        setError(null);
      })
      .catch((error) => {
        if (!cancelled) setError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [channel.id, recoveryEpoch]);

  useEffect(() => {
    showPinnedRef.current = showPinned;
  }, [showPinned]);

  function toggleReaction(messageId, emoji) {
    getSocket().emit("reaction:toggle", { messageId, emoji }, () => {});
    setReactingTo(null);
  }

  // Open the reaction picker anchored to the clicked button.
  function openReact(messageId, e) {
    setReactingTo({ id: messageId, rect: e.currentTarget.getBoundingClientRect(), expanded: false });
  }

  // ---- Edit / delete / forward ----
  function startEdit(m) {
    setMenuFor(null);
    const draft = (m.workItems || []).reduce((body, item) => {
      if (!item?.text || !item?.url) return body;
      const labelText = workItemLabel(item.id, item);
      const label = labelText.replace(/[\\`*_{}\[\]()#+.!|>~-]/g, "\\$&");
      return body.replace(item.text, `[${label}](${item.url})`);
    }, m.body);
    setEditing({ id: m.id, draft, attachments: m.attachments || [] });
  }

  function saveEdit() {
    if (!editing) return;
    const body = editing.draft.trim();
    if (!body) return;
    getSocket().emit("message:edit", { messageId: editing.id, body }, (res) => {
      if (res?.error) setError(res.error);
    });
    setEditing(null);
  }

  function deleteMessage(m) {
    setMenuFor(null);
    setConfirmDelete(m); // open the styled confirmation dialog
  }

  function confirmDeleteMessage() {
    const m = confirmDelete;
    setConfirmDelete(null);
    if (!m) return;
    getSocket().emit("message:delete", { messageId: m.id }, (res) => {
      if (res?.error) setError(res.error);
    });
  }

  function togglePin(m) {
    getSocket().emit("message:pin", { messageId: m.id }, (res) => {
      if (res?.error) setError(res.error);
      else onToast?.(m.pinnedAt ? t("messageUnpinned") : t("messagePinned"));
    });
  }

  async function issuePasswordHelp(messageId) {
    const { request } = await api.adminIssuePasswordHelp(messageId);
    setMessages((prev) =>
      prev.map((message) =>
        message.id === messageId ? { ...message, passwordHelpRequest: request } : message
      )
    );
  }

  function openPinnedPanel() {
    setSummaryRoot(null);
    setThread(null);
    setThreadJumpTargetId(null);
    setShowDetails(false);
    setShowMembers(false);
    setShowFiles(false);
    setShowPinned(true);
    api.getPinned(channel.id)
      .then(({ messages }) => setPinnedMessages(messages))
      .catch(() => {});
  }

  function openMembersPanel() {
    setSummaryRoot(null);
    setThread(null);
    setThreadJumpTargetId(null);
    setShowDetails(false);
    setShowPinned(false);
    setShowFiles(false);
    setShowMembers(true);
  }

  function openDetailsPanel() {
    setSummaryRoot(null);
    setThread(null);
    setThreadJumpTargetId(null);
    setShowPinned(false);
    setShowFiles(false);
    setShowDetails(true);
  }

  function openFilesPanel() {
    if (showFiles) return;
    setSummaryRoot(null);
    setThread(null);
    setThreadJumpTargetId(null);
    setShowDetails(false);
    setShowMembers(false);
    setShowPinned(false);
    setShowFiles(true);
    loadFiles();
  }

  function loadFiles() {
    setFilesLoading(true);
    setFilesError("");
    window.requestAnimationFrame(() => {
      api.getFiles(channel.id)
        .then(({ files }) => setFiles(files || []))
        .catch((error) => setFilesError(error.message || t("couldNotLoadFiles")))
        .finally(() => setFilesLoading(false));
    });
  }

  useImperativeHandle(ref, () => ({
    openDetailsPanel,
    openMembersPanel,
    openPinnedPanel,
    openFilesPanel,
  }));

  useEffect(() => {
    if (!thread && !summaryRoot && !showMembers && !showPinned && !showFiles && !forwardSelection.size) return undefined;
    function onKeyDown(event) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      if (forwardSelection.size) { clearForwardSelection(); return; }
      if (thread) {
        setThread(null);
        setThreadJumpTargetId(null);
        setThreadLightbox(null);
      } else if (summaryRoot) {
        setSummaryRoot(null);
      } else if (showMembers) {
        setShowMembers(false);
      } else if (showPinned) {
        setShowPinned(false);
      } else if (showFiles) {
        setShowFiles(false);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [showFiles, showMembers, showPinned, summaryRoot, thread, forwardSelection]);

  // Returns a promise so the ForwardModal can show per-destination progress.
  async function forwardTo(dest, options = {}) {
    let targetId = dest.id;
    let targetType = dest.kind === "dm" || dest.kind === "user" ? "dm" : "public";
    let targetChannel = null;
    if (dest.kind === "user") {
      const { channel } = await api.openDm(dest.id);
      targetChannel = channel;
      targetId = channel.id;
    }

    return new Promise((resolve, reject) => {
      getSocket().emit("message:forward", { messageId: options.messageId || forwarding.id, channelId: targetId, note: options.note || "" }, async (res) => {
        if (res?.error) return reject(new Error(res.error));
        // A single-destination forward opens the copy in context. Multi-forward
        // keeps the source conversation open instead of ending on whichever
        // destination happened to be processed last.
        if ((options.destinationCount ?? 1) === 1) {
          try {
            if (dest.kind === "user") {
              await onOpenForwardedDm?.({
                id: dest.id,
                displayName: dest.label,
                username: dest.handle?.replace(/^@/, ""),
                avatarUrl: dest.avatarUrl || null,
              }, targetChannel);
            } else {
              onJumpToMessage?.({
                channelId: targetId,
                messageId: res?.message?.id,
                channelType: targetType,
              }, { focus: "bottom" });
            }
          } catch (err) {
            return reject(err);
          }
        }
        resolve();
      });
    });
  }

  // Load older history when scrolling near the top (the server paginates with
  // ?before=<oldest loaded message's time>). Strictly older, so no overlap.
  function loadOlder() {
    if (loadingOlderRef.current || !hasMoreOlderRef.current || messages.length === 0) return;
    const oldest = messages[0];
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    api
      .getMessages(channel.id, { before: oldest.createdAt })
      .then(({ messages: older }) => {
        if (!older || older.length === 0) {
          hasMoreOlderRef.current = false;
          pendingPrependRef.current = null;
          return;
        }
        // Capture the current viewport only when history arrives. While the
        // request is pending, live messages and user scrolling are independent.
        const scroller = scrollerRef.current;
        const position = scroller
          ? { prevHeight: scroller.scrollHeight, prevTop: scroller.scrollTop }
          : null;
        setMessages((prev) => {
          const have = new Set(prev.map((m) => m.id));
          const fresh = older.filter((m) => !have.has(m.id));
          if (!fresh.length) {
            hasMoreOlderRef.current = false;
            return prev;
          }
          pendingPrependRef.current = position;
          const next = [...fresh, ...prev];
          onCacheMessages?.(channel.id, next);
          return next;
        });
      })
      .catch(() => {})
      .finally(() => {
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      });
  }

  function onMessagesScroll(e) {
    const scroller = e.currentTarget;
    // On touch layouts the fixed action toolbar must not linger after its
    // message scrolls behind the composer. Desktop hover actions should keep
    // their existing behavior while the pointer remains over the message.
    if (window.matchMedia("(max-width: 760px)").matches) {
      setActionsFor(null);
      setMenuFor(null);
    }
    const atBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
    setShowScrollToLatest(!atBottom);
    if (!jumpingRef.current && !(firstUnreadId && unreadScrollAppliedRef.current)) {
      stickToBottomRef.current = atBottom;
      if (atBottom) setNewMessageCount(0);
    } else {
      stickToBottomRef.current = false;
    }
    rememberCurrentScroll();
    if (jumpingRef.current) return; // don't paginate while a jump is settling
    if (scroller.scrollTop < 150) loadOlder();
  }

  function scrollToExactBottom(behavior = "auto") {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (behavior === "smooth") {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior });
    } else {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }

  function scrollToLatest() {
    setNewMessageCount(0);
    setShowScrollToLatest(false);
    stickToBottomRef.current = true;
    requestAnimationFrame(() => {
      const scroller = scrollerRef.current;
      if (!scroller) return;
      cancelAnimationFrame(latestScrollFrameRef.current);

      const startTop = scroller.scrollTop;
      const targetTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const startedAt = performance.now();
      const duration = 180;
      const animate = (now) => {
        const progress = Math.min(1, (now - startedAt) / duration);
        const eased = 1 - (1 - progress) ** 3;
        scroller.scrollTop = startTop + (targetTop - startTop) * eased;
        if (progress < 1) latestScrollFrameRef.current = requestAnimationFrame(animate);
      };
      latestScrollFrameRef.current = requestAnimationFrame(animate);
    });
  }

  function rememberCurrentScroll() {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    onRememberScroll?.(channel.id, {
      scrollTop: scroller.scrollTop,
      atBottom: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120,
    });
  }

  // After prepending older messages, keep the viewport anchored to what the user
  // was looking at (offset by the height we just added above it).
  useLayoutEffect(() => {
    const p = pendingPrependRef.current;
    if (!p) return;
    pendingPrependRef.current = null;
    justPrependedRef.current = true;
    const c = scrollerRef.current;
    if (c) c.scrollTop = c.scrollHeight - p.prevHeight + p.prevTop;
  }, [messages]);

  useEffect(() => {
    const el = messagesInnerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;

    let raf = 0;
    const ro = new ResizeObserver(() => {
      if (!stickToBottomRef.current || loading || jumpingRef.current) return;
      if (firstUnreadId && unreadScrollAppliedRef.current) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        scrollToExactBottom();
      });
    });

    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [loading]);

  useEffect(() => {
    return () => {
      rememberCurrentScroll();
    };
  }, [channel.id]);

  useLayoutEffect(() => {
    // Wait until messages are actually rendered (not the loading skeleton),
    // otherwise bottomRef/firstUnreadRef don't exist yet and the initial scroll
    // is silently lost.
    if (loading || messages.length === 0 || !historyReady) return;
    const grew = messages.length > prevLenRef.current;
    prevLenRef.current = messages.length;
    const shouldForceBottom =
      scrollToBottomTarget?.channelId === channel.id &&
      scrollToBottomTarget.id > handledBottomScrollRequestRef.current;

    // A prepend (older history) grows the list but must not yank to the bottom.
    if (justPrependedRef.current) {
      justPrependedRef.current = false;
      return;
    }

    if (!initialScrolledRef.current) {
      // First render of this channel: open at the first unread message (where
      // we left off), or at the bottom if everything's already been read.
      // A pending jump (e.g. "view original") takes over the scroll instead.
      initialScrolledRef.current = true;
      const settleInitialScroll = () => {
        clearTimeout(jumpSettleRef.current);
        jumpSettleRef.current = setTimeout(() => {
          jumpingRef.current = false;
          suppressGrowFollowRef.current = false;
        }, 1500);
      };
      if (jumpMessageId) {
        stickToBottomRef.current = false;
        return;
      }
      if (shouldForceBottom) {
        handledBottomScrollRequestRef.current = scrollToBottomTarget.id;
        onScrollToBottomTargetConsumed?.();
        scrollToExactBottom();
        stickToBottomRef.current = true;
        suppressGrowFollowRef.current = false;
        return;
      }
      if (firstUnreadId && firstUnreadRef.current) {
        unreadScrollAppliedRef.current = true;
        jumpingRef.current = true;
        stickToBottomRef.current = false;
        anchorUnreadDivider();
        settleUnreadAnchor();
        return;
      }
      if (initialScrollState) {
        if (!initialScrollState.atBottom) jumpingRef.current = true;
        stickToBottomRef.current = !!initialScrollState.atBottom;
        if (!initialScrollState.atBottom) {
          stickToBottomRef.current = false;
        }
        const scroller = scrollerRef.current;
        if (!scroller) return;
        if (initialScrollState.atBottom) {
          scrollToExactBottom();
          stickToBottomRef.current = true;
          suppressGrowFollowRef.current = false;
        } else {
          scroller.scrollTop = initialScrollState.scrollTop;
          stickToBottomRef.current = false;
          settleInitialScroll();
        }
        return;
      }
      scrollToExactBottom();
      stickToBottomRef.current = true;
      suppressGrowFollowRef.current = false;
    } else if (shouldForceBottom && !jumpMessageId) {
      handledBottomScrollRequestRef.current = scrollToBottomTarget.id;
      onScrollToBottomTargetConsumed?.();
      scrollToExactBottom();
      stickToBottomRef.current = true;
      suppressGrowFollowRef.current = false;
    } else if (
      grew &&
      stickToBottomRef.current &&
      !jumpMessageId &&
      !firstUnreadId &&
      !unreadScrollAppliedRef.current
    ) {
      // Follow new messages only when the user was already following the live
      // edge. If they are reading older messages, preserve their viewport.
      scrollToExactBottom();
      stickToBottomRef.current = true;
    }
  }, [messages, firstUnreadId, jumpMessageId, loading, historyReady, initialScrollState, scrollToBottomTarget]);

  // If the unread divider appears after the first initial-scroll pass, retry the
  // anchor once the divider exists. This avoids snapping back to the bottom
  // when unread state resolves a tick later than the message list.
  useEffect(() => {
    if (loading || !historyReady || !firstUnreadId || unreadScrollAppliedRef.current) return;
    if (!firstUnreadRef.current) return;
    unreadScrollAppliedRef.current = true;
    jumpingRef.current = true;
    stickToBottomRef.current = false;
    requestAnimationFrame(() => {
      anchorUnreadDivider();
      settleUnreadAnchor();
    });
  }, [anchorUnreadDivider, firstUnreadId, historyReady, loading, settleUnreadAnchor]);

  // The "New" divider marks where you left off on open; once you've had a few
  // seconds to see it, drop it so it doesn't linger in the conversation.
  useEffect(() => {
    if (!firstUnreadId) return;
    stickToBottomRef.current = false;
    requestAnimationFrame(() => {
      const scroller = scrollerRef.current;
      if (!scroller) return;
      const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const delta = Math.round(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight);
      if (maxTop > 0 && delta <= 0) {
        scroller.scrollTop = Math.max(0, maxTop - 1);
      }
    });
    const t = setTimeout(() => setFirstUnreadId(null), 6000);
    return () => {
      clearTimeout(t);
      unreadScrollAppliedRef.current = false;
    };
  }, [firstUnreadId]);

  // Keep a jumped-to message highlighted until the user starts another action.
  useEffect(() => {
    if (!highlightId) return undefined;
    const clearHighlight = () => setHighlightId(null);
    document.addEventListener("pointerdown", clearHighlight);
    return () => document.removeEventListener("pointerdown", clearHighlight);
  }, [highlightId]);

  // Scroll to + highlight a jumped-to message (e.g. a forwarded
  // message's original), once it's present in the loaded history.
  const jumpHandledRef = useRef(null); // guards against re-running after the target lands
  const jumpLoadingRef = useRef(null); // guards against duplicate around-message requests

  // A consumed jump can be requested again later for the same message. Clear
  // the guard after the parent clears the request so the next click is not
  // mistaken for the already-handled jump.
  useEffect(() => {
    if (!jumpMessageId) {
      jumpHandledRef.current = null;
      jumpLoadingRef.current = null;
    }
  }, [jumpMessageId]);

  useEffect(() => {
    if (!jumpMessageId || loading || !historyReady) return;
    if (jumpHandledRef.current === jumpMessageId) return;

    // While a jump is settling, suppress the scroll-up pagination: the pane
    // opens at the top (initial auto-scroll is deferred to us), so an animated
    // scroll would momentarily sit at scrollTop 0 and trigger loadOlder, whose
    // prepend would knock the target back out of view. We re-enable it shortly
    // after the (instant) scroll lands.
    const settleJump = () => {
      clearTimeout(jumpSettleRef.current);
      jumpSettleRef.current = setTimeout(() => {
        jumpingRef.current = false;
      }, 1500);
    };

    const scrollToTarget = () => {
      const el = document.querySelector(`.messages [data-mid="${jumpMessageId}"]`);
      if (!el) return false;
      const behavior = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
      // Align the top of the message with the viewport so long messages are
      // readable from their beginning instead of being clipped around center.
      el.scrollIntoView({ block: "start", behavior });
      setHighlightId(jumpMessageId);
      return true;
    };

    if (!messages.some((message) => message.id === jumpMessageId)) {
      if (jumpLoadingRef.current === jumpMessageId) return;
      jumpLoadingRef.current = jumpMessageId;
      jumpingRef.current = true;
      api
        .getMessages(channel.id, { around: jumpMessageId })
        .then(({ messages: windowed }) => {
          if (!windowed.some((message) => message.id === jumpMessageId)) {
            setError(t("couldNotLocateMessage"));
            onJumpConsumed?.();
            jumpingRef.current = false;
            return;
          }
          setMessages(windowed);
          onCacheMessages?.(channel.id, windowed);
        })
        .catch(() => {
          setError(t("couldNotLoadMessage"));
          onJumpConsumed?.();
          jumpingRef.current = false;
        });
      return;
    }

    jumpHandledRef.current = jumpMessageId;
    jumpLoadingRef.current = null;
    jumpingRef.current = true;
    if (scrollToTarget()) {
      onJumpConsumed?.();
      settleJump();
    } else {
      requestAnimationFrame(() => {
        if (scrollToTarget()) {
          onJumpConsumed?.();
          settleJump();
        } else {
          setError(t("couldNotLocateMessage"));
          onJumpConsumed?.();
          jumpingRef.current = false;
        }
      });
    }
  }, [jumpMessageId, messages, channel.id, loading, historyReady]);

  // Every external jump is a fresh request, even when this thread is already
  // open or the same reply is selected again.
  useEffect(() => {
    if (!openThreadJumpMessageId) return;
    setThreadJumpTargetId(openThreadJumpMessageId);
    setThreadJumpRequestId((requestId) => requestId + 1);
  }, [openThreadJumpMessageId]);

  // Open a specific thread on request (e.g. clicking a thread reply in Activity).
  useEffect(() => {
    if (!openThreadId) return;
    let cancelled = false;
    api
      .getThread(channel.id, openThreadId)
      .then(({ parent }) => {
        if (!cancelled && parent) setThread(parent);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) onThreadOpened?.();
      });
    return () => {
      cancelled = true;
    };
  }, [openThreadId, channel.id]);

  const isDm = channel.type === "dm";
  // A freshly opened self-DM can arrive before the conversation list supplies isSelf.
  const isSelfDm = isDm && (channel.isSelf || channel.dmUserId === user.id || channel.name?.startsWith("dm-self-"));
  const dmUser = isDm ? usersById.get(channel.dmUserId) : null;
  const dmParticipants = (channel.participants || []).filter((person) => person.id !== user.id);
  const dmAvatarName = dmUser?.displayName || channel.dmName || "?";
  const dmLabel = channel.dmName || (dmParticipants.length ? dmParticipants.map((person) => person.displayName).join(", ") : dmAvatarName);
  const dmDisplayLabel = truncateDmTitle(dmLabel);
  const dmAvatar = dmUser?.avatarUrl || null;
  const isGroupDm = isDm && ((channel.members || []).length > 2 || dmParticipants.length > 1);
  const channelMemberCount = channel.memberCount ?? channel.members?.length ?? channel.participants?.length ?? 0;

  useEffect(() => {
    if (!isMember || !canPost || openThreadId) return undefined;
    const focusTimer = window.setTimeout(() => composerRef.current?.focus(), 0);
    return () => window.clearTimeout(focusTimer);
  }, [channel.id, canPost, isMember, openThreadId]);

  const isCreator = !isDm && channel.createdBy === user.id;
  const canToggleStarred = isDm && dmParticipants.length <= 1 && !!dmUser?.id && dmUser.id !== user.id;
  const canToggleGroupDmStarred = isGroupDm && isMember;
  const dmStarred = isGroupDm ? isChannelStarred : isStarred;
  // #general is the default channel — everyone stays in it, so no Leave action.
  const isGeneral = (channel.name || "").toLowerCase() === "general";

  const typingNames = Object.values(typingUsers);
  const typingText =
    typingNames.length === 1
      ? `${typingNames[0]} is typing…`
      : typingNames.length === 2
      ? `${typingNames[0]} and ${typingNames[1]} are typing…`
      : typingNames.length >= 3
      ? `${typingNames[0]} and ${typingNames.length - 1} others are typing…`
      : "";

  const hasSidePanel = !!thread || !!summaryRoot || showMembers || showPinned || showFiles;

  return (
    <main
      className={`channel-view ${hasSidePanel ? "has-side-panel" : ""}`}
      data-testid="channel-view"
      data-channel-joined={roomJoined ? "true" : "false"}
    >
      <div className="channel-main" style={{ position: "relative" }}>
      {threadLightbox && (
        <LightboxImage
          src={threadLightbox.src}
          name={threadLightbox.name}
          sender={threadLightbox.sender}
          onClose={() => setThreadLightbox(null)}
        />
      )}
      {!isMember && !channel.isArchived && (
        <div className="join-bar">
          <span className="join-text">
            {t("previewingChannel")} <strong>#{channel.name}</strong>
          </span>
          <button
            className="join-btn"
            data-testid="join-channel"
            aria-label={`${t("joinChannel")} #${channel.name}`}
            onClick={() => onJoin(channel)}
          >
            {t("joinChannel")}
          </button>
        </div>
      )}
      <header className="channel-header conversation-header" data-testid="channel-header">
        {isDm ? (
          <>
            {(canToggleStarred || canToggleGroupDmStarred) && (
              <button
                type="button"
                className={`dm-starred-toggle ${dmStarred ? "active" : ""}`}
                data-testid="dm-starred-toggle"
                aria-label={dmStarred ? `Remove ${dmLabel} from Starred` : `Mark ${dmLabel} as Starred`}
                aria-pressed={dmStarred}
                title={dmStarred ? t("unstarConversation") : t("starConversation")}
                onClick={() => isGroupDm ? onToggleChannelStarred?.(channel.id) : onToggleStarred?.(dmUser.id)}
              >
                <StarIcon size={20} strokeWidth={1.9} fill={dmStarred ? "currentColor" : "none"} />
              </button>
            )}
            {isGroupDm ? <GroupAvatar size={36} /> : <Avatar name={dmAvatarName} src={dmAvatar} size={36} />}
            {isGroupDm ? (
              <span className="ch-name dm-name-btn" data-testid="channel-title" aria-label={dmLabel}>
                <bdi dir="auto">{dmDisplayLabel}</bdi>
              </span>
            ) : (
              <div className="dm-header-person">
                <button
                  type="button"
                  className="ch-name ch-name-btn dm-name-btn interactive-name"
                  data-testid="channel-title"
                  aria-label={dmLabel}
                  title={t("viewProfile")}
                  onClick={() => dmUser?.id && onOpenProfile?.(dmUser.id)}
                >
                  {isSelfDm ? (
                    <>
                      <bdi dir="auto">{dmUser?.displayName || dmDisplayLabel}</bdi>{" "}
                      <bdi dir="auto">({t("you")})</bdi>
                    </>
                  ) : (
                    <bdi dir="auto">{dmDisplayLabel}</bdi>
                  )}
                </button>
                {!isSelfDm && <BirthdayStatus birthday={dmUser?.birthday} />}
              </div>
            )}
            <div className="header-actions">
              <ConversationNotificationButton channel={channel} onToast={onToast} />
              <ChannelOptionButton
                active={showFiles}
                data-testid="channel-files"
                title={t("viewFiles")}
                label={`Files in ${dmLabel}`}
                aria-controls="conversation-files-panel"
                onClick={openFilesPanel}
                icon={<PaperclipIcon size={16} strokeWidth={1.8} />}
              />
              {isGroupDm && (
                <ChannelOptionButton
                  active={showMembers}
                  className="channel-members-action"
                  data-testid="channel-members"
                  title={t("viewMembers")}
                  label={t("viewMembers")}
                  aria-controls="members-panel"
                  onClick={openMembersPanel}
                  icon={<><UsersRoundIcon size={16} strokeWidth={1.8} /><span className="channel-members-count">{channelMemberCount}</span></>}
                />
              )}
            </div>
          </>
        ) : (
          <>
            {isMember && (
              <ChannelStarButton channel={channel} isChannelStarred={isChannelStarred} onToggleChannelStarred={onToggleChannelStarred} />
            )}
            <button
              className="ch-name ch-name-btn interactive-name"
              data-testid="channel-title"
              title={t("viewChannelDetails")}
              onClick={openDetailsPanel}
            >
              {channel.type === "private" ? "🔒" : "#"} {channel.name}
            </button>
            {channel.topic && (
              <span className="ch-topic" data-testid="channel-topic">
                {channel.topic}
              </span>
            )}
            <div className="header-actions">
              {isMember && <ConversationNotificationButton channel={channel} onToast={onToast} />}
              <ChannelOptionButton
                className="channel-search-action"
                data-testid="channel-search"
                title={t("searchThisChannel")}
                label={`Search in #${channel.name}`}
                aria-expanded={undefined}
                aria-pressed={undefined}
                onClick={() => onSearchInChannel?.(channel.name)}
                icon={<SearchIcon size={15} strokeWidth={1.9} />}
              />
              <ChannelOptionButton
                active={showMembers}
                className="channel-members-action"
                data-testid="channel-members"
                title={t("viewMembers")}
                label={t("viewMembers")}
                aria-controls="members-panel"
                onClick={openMembersPanel}
                icon={<><UsersRoundIcon size={16} strokeWidth={1.8} /><span className="channel-members-count">{channelMemberCount}</span></>}
              />
              <ChannelOverflow key={channel.id} onPins={openPinnedPanel} onFiles={openFilesPanel} active={showPinned || showFiles} />
            </div>
          </>
        )}
      </header>

      <div className="messages-shell">
        <div
          className="messages"
          data-testid="messages"
          ref={scrollerRef}
          onScroll={onMessagesScroll}
        >
          <div className="messages-inner" ref={messagesInnerRef}>
          {loadingOlder && <div className="older-loader">{t("loadingEarlierMessages")}</div>}
          {loading ? (
            <MessagesSkeleton />
          ) : messages.length === 0 ? (
            <div className="empty-state">
              {isDm ? (
                <>
                  {isGroupDm ? <GroupAvatar size={56} /> : <Avatar name={dmAvatarName} src={dmAvatar} size={56} />}
                  <h3><bdi dir="auto">{dmDisplayLabel}</bdi></h3>
                  <p>{t("directMessageHistoryStart")}</p>
                </>
              ) : (
                <>
                  <div className="empty-state-glyph">{channel.type === "private" ? "🔒" : "#"}</div>
                  <h3>{channel.name}</h3>
                  <p>{t(channel.type === "private" ? "privateChannelBeginning" : "channelBeginning", { channel: `#${channel.name}` })} 👋</p>
                  {!channel.isArchived && isMember && <ChannelSetupActions channel={channel} onAddPeople={onAddPeople} onUpdated={onChannelUpdated} onOpenDetails={openDetailsPanel} />}
                </>
              )}
            </div>
          ) : (
            <>
              {messages.every((message) => message.kind === "system") && isMember && !channel.isArchived && !isDm && (
                <ChannelSetupActions channel={channel} onAddPeople={onAddPeople} onUpdated={onChannelUpdated} onOpenDetails={openDetailsPanel} inline />
              )}
              {messages.map((m, i) => {
              const prev = messages[i - 1];
              // A day divider whenever the calendar day changes (and at the top).
              const isNewDay = !prev || isDifferentDay(prev.createdAt, m.createdAt);
              const grouped = shouldGroupWithPreviousMessage(prev, m);
              const dayDivider = isNewDay ? (
                <div className="day-divider">
                  <span className="day-divider-label">{formatDayDivider(m.createdAt)}</span>
                </div>
              ) : null;

              if (m.kind === "system") {
                return (
                  <Fragment key={m.id}>
                    {dayDivider}
                    <SystemMessage m={m} />
                  </Fragment>
                );
              }
              return (
                <Fragment key={m.id}>
                  {dayDivider}
                  {m.id === firstUnreadId && (
                    <div className="new-divider" ref={firstUnreadRefCallback}>
                      <span className="new-divider-label">{t("newMessages")}</span>
                    </div>
                  )}
                  <Message
                    m={m}
                    selectionMode={selectionMode}
                    selectedForForward={forwardSelection.has(m.id)}
                    onSelectForForward={() => toggleForwardSelection(m)}
                    onBeginForwardSelection={() => beginForwardSelection(m)}
                    channelId={channel.id}
                    channelType={channel.type}
                    grouped={grouped}
                    highlighted={highlightId === m.id}
                    currentUserId={user.id}
                    usersById={usersById}
                    renderMarkdown={renderMarkdown}
                    emojiMap={emojiMap}
                    canJumpToForward={canJumpToForward}
                    saved={savedIds?.has(m.id)}
                    onToggleSave={() => onToggleSave?.(m.id)}
                    onOpenProfile={onOpenProfile}
                    onSummarizeThread={runtimeConfigQuery.data?.threadSummaries && isMember ? () => {
                      setActionsFor(null);
                      setMenuFor(null);
                      setReactingTo(null);
                      setThread(null);
                      setThreadJumpTargetId(null);
                      setShowDetails(false);
                      setShowMembers(false);
                      setShowPinned(false);
                      setShowFiles(false);
                      setSummaryRoot(m);
                    } : undefined}
                    onOpenGroup={onOpenGroup}
                    onOpenChannel={onOpenChannel}
                    showActions={actionsFor === m.id}
                    onActivate={() => {
                      setActionsFor(m.id);
                      setMenuFor((openId) => (openId && openId !== m.id ? null : openId));
                    }}
                    onDeactivate={() => setActionsFor((activeId) => (activeId === m.id ? null : activeId))}
                    editing={null}
                    menuOpen={menuFor === m.id}
                    pickerOpen={reactingTo?.id === m.id}
                    onReact={(e) => {
                      setActionsFor(m.id);
                      openReact(m.id, e);
                    }}
                    onToggleReaction={(emoji) => toggleReaction(m.id, emoji)}
                    canInteract={isMember && !channel.isArchived}
                    onOpenThread={() => {
                      setSummaryRoot(null);
                      setActionsFor(null);
                      setShowDetails(false);
                      if (m.parentId) {
                        setThreadJumpTargetId(m.id);
                        setThreadJumpRequestId((requestId) => requestId + 1);
                        if (thread?.id !== m.parentId) {
                          api.getThread(channel.id, m.parentId).then(({ parent }) => setThread(parent)).catch((err) => setError(err.message));
                        }
                      } else {
                        setThreadJumpTargetId(null);
                        setThread(m);
                      }
                    }}
                    onQuote={() => {
                      setActionsFor(null);
                      setMenuFor(null);
                      composerRef.current?.quoteMessage(m);
                    }}
                    onForward={() => setForwarding(m)}
                    onJump={onJumpToMessage}
                    onToggleMenu={() => setMenuFor((id) => (id === m.id ? null : m.id))}
                    onCloseMenu={() => setMenuFor(null)}
                    onStartEdit={() => startEdit(m)}
                    onDelete={() => deleteMessage(m)}
                    onEditChange={(draft) => setEditing((e) => ({ ...e, draft }))}
                    onEditSave={saveEdit}
                    onEditCancel={() => setEditing(null)}
                    onTogglePin={() => togglePin(m)}
                    onIssuePasswordHelp={() => issuePasswordHelp(m.id)}
                    onToast={onToast}
                    canPin={!isDm && isMember && !channel.isArchived}
                    canQuote={isDm}
                  />
                </Fragment>
              );
              })}
            </>
          )}
            <div ref={bottomRef} />
          </div>
        </div>
        {shiftHeld && forwardSelection.size === 0 && <div className="forward-selection-hint" role="status">Click messages to select them for forwarding. Press Escape to cancel.</div>}
        {forwardSelection.size > 0 && <div className="forward-selection-toolbar" role="toolbar" aria-label="Selected messages">
          <span className="forward-selection-count">{forwardSelection.size} selected</span>
          <span className="forward-selection-shortcut">Press <kbd>Esc</kbd> to clear</span>
          <button type="button" className="btn-secondary" onClick={clearForwardSelection}>Cancel</button>
          <button type="button" className="btn-primary" onClick={() => setForwarding(selectedMessages[0])}>Forward</button>
        </div>}
        {((showScrollToLatest || newMessageCount > 0) && (!thread || newMessageCount > 0)) && (
          <button
            type="button"
            className="new-messages-button timeline-jump-button"
            data-testid="new-messages-button"
            onClick={scrollToLatest}
            aria-label={newMessageCount > 0
              ? `Scroll to latest, ${newMessageCount} new ${newMessageCount === 1 ? "message" : "messages"}`
              : "Scroll to latest message"}
            title={newMessageCount > 0 ? t("viewNewMessages") : t("jumpToLatest")}
          >
            {newMessageCount > 0 && (
              <span className="new-messages-count" data-testid="new-messages-count" aria-hidden="true">
                {newMessageCount > 99 ? "99+" : newMessageCount}
              </span>
            )}
            <ChevronsDownIcon size={17} strokeWidth={2.2} aria-hidden="true" />
          </button>
        )}
      </div>

      {reactingTo &&
        (() => {
          const r = reactingTo.rect;
          const PW = Math.min(reactingTo.expanded ? 352 : 252, window.innerWidth - 16);
          const PH = Math.min(reactingTo.expanded ? 435 : 132, window.innerHeight - 24);
          let left = Math.max(8, Math.min(r.left, window.innerWidth - PW - 8));
          let top = r.bottom + 6;
          if (top + PH > window.innerHeight) top = Math.max(8, r.top - PH - 6);
          top = Math.max(8, Math.min(top, window.innerHeight - PH - 8));
          return (
            <div className="reaction-picker" style={{ top, left }}>
              <ReactionPicker
                onPick={(value) => toggleReaction(reactingTo.id, value)}
                onClose={() => setReactingTo(null)}
                onExpand={() => setReactingTo((current) => current && { ...current, expanded: true })}
                expanded={reactingTo.expanded}
                customEmojis={customEmojis}
                onAddCustom={() => {
                  setReactingTo(null);
                  onAddCustomEmoji?.();
                }}
              />
            </div>
          );
        })()}

      {error && <div className="error" data-testid="channel-error">{error}</div>}

      {typingText && (
        <div className="typing-indicator" data-testid="typing-indicator">
          <span className="typing-dots"><i /><i /><i /></span>
          {typingText}
        </div>
      )}

      {isMember && canPost && (
        <Composer
          ref={composerRef}
          key={channel.id}
          channel={channel}
          users={users}
          channels={channels}
          onFindChannels={onFindChannels}
          customEmojis={customEmojis}
          mode={mode}
          onAddCustomEmoji={onAddCustomEmoji}
          onToast={onToast}
          onError={setError}
          onChannelUpdated={onChannelUpdated}
          captureScreenDrops={!thread}
          editing={editing}
          onEditSave={() => setEditing(null)}
          onEditCancel={() => {
            setEditing(null);
            setError(null);
          }}
        />
      )}
      {channel.isArchived && <div className="channel-readonly-notice" role="status" data-testid="channel-archived-notice">
          <strong>{t("archivedChannel")}</strong>
          <span>{t("archiveChannelHint")}</span>
        </div>}
        {isMember && !channel.isArchived && !canPost && (
        <div className="channel-readonly-notice" role="status" data-testid="channel-readonly-notice">
          <strong>{t("managersOnly")}</strong>
          <span>{t("channelReadOnlyHint")}</span>
        </div>
      )}
      </div>

      {summaryRoot && (
        <div style={{ display: thread ? "none" : "contents" }}>
          <ThreadSummaryPanel
            channel={channel}
            key={summaryRoot.id}
            root={summaryRoot}
            onOpenThread={(messageId) => { setThreadJumpTargetId(messageId || null); if (messageId) setThreadJumpRequestId((id) => id + 1); setThread(summaryRoot); }}
            renderMarkdown={renderMarkdown}
            onClose={() => setSummaryRoot(null)}
          />
        </div>
      )}
      {thread ? (
        <>
          <AppErrorBoundary resetKey={`${channel.id}:${thread.id}`} fallback="The thread panel could not be loaded. The channel is still available.">
          <ThreadPanel
            key={thread.id}
            channel={channel}
            recoveryEpoch={recoveryEpoch}
            root={thread}
            user={user}
            users={users}
            channels={channels}
            customEmojis={customEmojis}
            canJumpToForward={canJumpToForward}
            onJumpToMessage={onJumpToMessage}
            onForward={(m) => setForwarding(m)}
            onTogglePin={togglePin}
            canPin={!isDm && isMember && !channel.isArchived}
            canInteract={isMember && !channel.isArchived}
            savedIds={savedIds}
            onToggleSave={onToggleSave}
            onOpenProfile={onOpenProfile}
            onOpenGroup={onOpenGroup}
            onOpenChannel={onOpenChannel}
            onFindChannels={onFindChannels}
            onAddCustomEmoji={onAddCustomEmoji}
            onClose={() => { setThread(null); setThreadJumpTargetId(null); setThreadLightbox(null); }}
            onBackToSummary={summaryRoot?.id === thread.id ? () => { setThread(null); setThreadJumpTargetId(null); setThreadLightbox(null); } : undefined}
            onThreadRead={onThreadRead}
            onChannelUpdated={onChannelUpdated}
            canPost={canPost}
            onOpenLightbox={(src, name, sender) => setThreadLightbox({ src, name, sender })}
            onToast={onToast}
            openThreadJumpMessageId={threadJumpTargetId || openThreadJumpMessageId}
            openThreadJumpRequestId={threadJumpTargetId ? threadJumpRequestId : 0}
            composerFocusRequest={composerFocusRequest}
          />
          </AppErrorBoundary>
        </>
      ) : summaryRoot ? null : showMembers ? (
        <MembersPanel
          channel={{ ...channel, currentUserId: user.id }}
          users={users}
          onOpenProfile={onOpenProfile}
          onAddPeople={channel.isArchived ? undefined : onAddPeople}
          onRemoveMember={channel.isArchived ? undefined : onRemoveMember}
          onPromoteManager={channel.isArchived ? undefined : onPromoteManager}
          onUpdated={onChannelUpdated}
          onClose={() => setShowMembers(false)}
        />
      ) : showPinned ? (
        <PinnedPanel
          messages={pinnedMessages}
          renderMarkdown={renderMarkdown}
          emojiMap={emojiMap}
          onUnpin={(m) => togglePin(m)}
          canUnpin={!isDm && isMember && !channel.isArchived}
          onClose={() => setShowPinned(false)}
        />
      ) : showFiles ? (
        <FilesPanel
          files={files}
          loading={filesLoading}
          error={filesError}
          conversationLabel={isDm ? dmLabel : `#${channel.name}`}
          onRetry={loadFiles}
          onClose={() => setShowFiles(false)}
          onJump={(file) => {
            setShowFiles(false);
            onJumpToMessage?.({
              channelId: channel.id,
              channelType: channel.type,
              messageId: file.messageId,
              threadId: file.parentId || undefined,
            });
          }}
        />
      ) : null}

      {showDetails && (
        <ChannelDetailsPanel
          channel={channel}
          users={users}
          channels={channels}
          user={user}
          onAddPeople={onAddPeople}
          onPromoteManager={onPromoteManager}
          onChangeVisibility={() => onChangeVisibility?.(channel, "public")}
          onLeave={() => {
            setShowDetails(false);
            setConfirmLeave(true);
          }}
          onUpdated={(updated) => onChannelUpdated?.(updated)}
          onOpenProfile={onOpenProfile}
          onClose={() => setShowDetails(false)}
        />
      )}

      {forwarding && (
        <ForwardModal
          message={forwarding}
          messages={selectedMessages.length ? selectedMessages : [forwarding]}
          channels={forwardChannels}
          dms={dms}
          users={users}
          channelId={channel.id}
          channelType={channel.type}
          currentUserId={user.id}
          usersById={usersById}
          renderMarkdown={renderMarkdown}
          emojiMap={emojiMap}
          customEmojis={customEmojis}
          onAddCustomEmoji={onAddCustomEmoji}
          onForward={forwardTo}
          onSuccess={(destinations) => {
            if (destinations.length > 1 && destinations.some((destination) => destination.kind === "user")) {
              onDmsChanged?.();
            }
            const first = destinations[0];
            const firstLabel = first?.kind === "channel" ? `#${first.label}` : first?.label;
            const remainder = destinations.length - 1;
            onToast?.(`Forwarded to ${firstLabel}${remainder > 0 ? ` and ${remainder} other${remainder === 1 ? "" : "s"}` : ""}`);
          }}
          onClose={() => { setForwarding(null); clearForwardSelection(); }}
        />
      )}

      {confirmDelete && (
        <ConfirmDialog
          title={t("deleteMessageQuestion")}
          message={t("deleteMessageConfirm")}
          confirmLabel={t("delete")}
          className="message-delete-confirm-modal"
          danger
          onConfirm={confirmDeleteMessage}
          onCancel={() => setConfirmDelete(null)}
        />
      )}

      <LeaveChannelDialog
        open={confirmLeave}
        channel={channel}
        users={users}
        currentUserId={user.id}
        onLeave={onLeave}
        onDelete={onDeleteChannel}
        onClose={() => setConfirmLeave(false)}
      />
    </main>
  );
});

export default ChannelView;

function ChannelSetupActions({ channel, onAddPeople, onUpdated, onOpenDetails, inline = false }) {
  const { t } = useI18n();
  const [showAddGroup, setShowAddGroup] = useState(false);
  return (
    <div className={`empty-state-setup${inline ? " channel-setup-inline" : ""}`} aria-label={t("setUpChannel")}>
      <strong>{t("makeSpaceUseful")}</strong>
      <span>{t("makeSpaceUsefulHint")}</span>
      <div className="empty-state-actions">
        {channel.name?.toLowerCase() !== "general" && (
          <button type="button" className="empty-state-action primary" data-testid="empty-channel-add-people" onClick={onAddPeople}>
            <UserPlusIcon size={16} strokeWidth={1.9} />
            {t("addPeople")}
          </button>
        )}
        {channel.name?.toLowerCase() !== "general" && (
          <button type="button" className="empty-state-action" data-testid="empty-channel-add-group" onClick={() => setShowAddGroup(true)}>
            <UsersRoundIcon size={16} strokeWidth={1.9} />
            {t("addGroup")}
          </button>
        )}
        <button type="button" className="empty-state-action" data-testid="empty-channel-details" onClick={onOpenDetails}>
          <FileTextIcon size={16} strokeWidth={1.9} />
          {t("addTopicOrDescription")}
        </button>
      </div>
      {showAddGroup && <AddGroupModal channel={channel} onUpdated={onUpdated} onClose={() => setShowAddGroup(false)} />}
    </div>
  );
}

function PinnedPanel({ messages, renderMarkdown, emojiMap, onUnpin, canUnpin = true, onClose }) {
  const { t } = useI18n();
  return (
    <aside id="pinned-panel" className="side-panel pinned-panel" data-testid="pinned-panel">
      <div className="panel-header">
        <span className="panel-title">{t("pinnedMessages")}</span>
        <CloseButton size="sm" onClick={onClose} label={t("close")} />
      </div>
      <div className="panel-body">
        {messages.length === 0 ? (
          <p className="pinned-empty">{t("noPinnedMessages")}</p>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="pinned-item">
              <div className="pinned-item-meta">
                <strong>{m.author?.displayName || "Unknown"}</strong>
              </div>
              <div
                className="pinned-item-body markdown"
                dangerouslySetInnerHTML={{ __html: renderMarkdown(m.body || "", { mentionedChannels: m.mentionedChannels, workItems: m.workItems }) }}
              />
              {canUnpin && <button className="pinned-unpin" data-testid={`pinned-${m.id}-unpin`} onClick={() => onUnpin(m)}>
                  {t("unpinMessage")}
                </button>}
            </div>
          ))
        )}
      </div>
    </aside>
  );
}

function fileCategory(file) {
  const type = String(file.contentType || "").toLowerCase();
  if (file.isImage || type.startsWith("image/")) return "Images";
  if (type.startsWith("audio/") || type.startsWith("video/")) return "Audio & video";
  if (type.includes("pdf") || type.includes("document") || type.includes("spreadsheet") || type.startsWith("text/")) return "Documents";
  return "Other";
}

function FilesPanel({ files, loading, error, conversationLabel, onRetry, onClose, onJump }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [unavailable, setUnavailable] = useState(new Set());
  const searchInputRef = useRef(null);
  const fileRowRefs = useRef([]);
  useEffect(() => {
    const focusFrame = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(focusFrame);
  }, []);
  const normalizedQuery = query.trim().toLowerCase();
  const visibleFiles = useMemo(() => {
    const matchingFiles = files.filter((file) => {
      const matchesFilter = filter === "All" || fileCategory(file) === filter;
      return matchesFilter && (!normalizedQuery || file.name.toLowerCase().includes(normalizedQuery));
    });
    if (!normalizedQuery) return matchingFiles;
    return matchingFiles.sort((a, b) => {
      const aName = a.name.toLowerCase();
      const bName = b.name.toLowerCase();
      const aStarts = aName.startsWith(normalizedQuery);
      const bStarts = bName.startsWith(normalizedQuery);
      if (aStarts !== bStarts) return aStarts ? -1 : 1;
      return aName.localeCompare(bName, undefined, { numeric: true, sensitivity: "base" });
    });
  }, [files, filter, normalizedQuery]);

  useEffect(() => {
    setActiveIndex(0);
    fileRowRefs.current = [];
  }, [query, filter]);

  const [activeIndex, setActiveIndex] = useState(0);
  useEffect(() => {
    fileRowRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, visibleFiles.length]);

  function onSearchKeyDown(event) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!visibleFiles.length) return;
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((index) =>
        (index + delta + visibleFiles.length) % visibleFiles.length,
      );
      return;
    }
    if (event.key === "Enter" && visibleFiles[activeIndex]) {
      event.preventDefault();
      onJump(visibleFiles[activeIndex]);
    }
  }

  const downloadFile = useCallback(async (file) => {
    try {
      const response = await fetch(`${getBackendUrl()}${file.url}?download=1`, {
        headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
      });
      if (!response.ok) throw new Error("unavailable");
      const href = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = href;
      link.download = file.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 0);
    } catch {
      setUnavailable((previous) => new Set(previous).add(file.id));
    }
  }, []);

  return (
    <aside className="side-panel files-panel" id="conversation-files-panel" data-testid="files-panel" role="complementary" aria-label={`Files in ${conversationLabel}`}>
      <div className="panel-header">
        <div>
          <span className="panel-title">{t("files")}</span>
        </div>
        <CloseButton size="sm" onClick={onClose} label={t("closeFiles")} />
      </div>
      <div className="files-panel-controls">
        <InputShell className="files-search">
          <SearchIcon size={16} aria-hidden="true" />
          <Input ref={searchInputRef} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={onSearchKeyDown} placeholder={t("searchFiles")} aria-label={t("searchFiles")} />
        </InputShell>
        <div className="files-filters" role="group" aria-label={t("filterFiles")}>
          {["All", "Images", "Documents", "Audio & video", "Other"].map((label) => (
            <button key={label} type="button" className={filter === label ? "active" : ""} aria-pressed={filter === label} onClick={() => setFilter(label)}>{({ All: t("allFiles"), Images: t("images"), Documents: t("documents"), "Audio & video": t("audioAndVideo"), Other: t("other") })[label]}</button>
          ))}
        </div>
      </div>
      <div className="panel-body files-panel-body">
        {loading ? <div className="files-empty files-loading" aria-label={t("loadingFiles")}><span>{t("loadingFiles")}</span></div>
          : error ? <div className="files-empty"><strong>{t("couldNotLoadFiles")}</strong><button type="button" onClick={onRetry}>{t("tryAgain")}</button></div>
          : files.length === 0 ? <div className="files-empty"><PaperclipIcon size={28} aria-hidden="true" /><strong>{t("noFilesYet")}</strong><span>{t("filesWillAppear")}</span></div>
          : visibleFiles.length === 0 ? <div className="files-empty"><strong>{t("noMatchingFiles")}</strong><button type="button" onClick={() => { setQuery(""); setFilter("All"); }}>{t("clearFilters")}</button></div>
          : visibleFiles.map((file, index) => (
            <div
              className={`file-row${unavailable.has(file.id) ? " unavailable" : ""}${index === activeIndex ? " active" : ""}`}
              key={file.id}
              ref={(element) => { fileRowRefs.current[index] = element; }}
            >
              <div className="file-type" aria-hidden="true">{fileCategory(file) === "Images" ? "IMG" : (file.name || "FILE").split(".").pop()?.slice(0, 4).toUpperCase()}</div>
              <div className="file-info">
                <strong>{file.name}</strong>
                {unavailable.has(file.id) ? <span>{t("fileNoLongerAvailableShort")}</span> : <span>{file.contentType || t("file")} · {formatSize(file.size)} · {file.author?.displayName || t("unknown")} · {formatDate(file.createdAt)}</span>}
              </div>
              <div className="file-actions">
                <button type="button" className="file-download" onClick={() => onJump(file)} title={t("jumpToMessage")} aria-label={t("jumpToMessageContaining").replace("{file}", file.name)}>
                  <MessageSquareTextIcon size={17} strokeWidth={2} />
                </button>
                <button type="button" className="file-download" disabled={unavailable.has(file.id)} onClick={() => downloadFile(file)} title={t("downloadFile")} aria-label={t("downloadFile")}>
                  {unavailable.has(file.id) ? <FileIcon size={17} /> : <DownloadIcon size={17} />}
                </button>
              </div>
            </div>
          ))}
      </div>
    </aside>
  );
}

function ChannelOverflow({ onPins, onFiles, active }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event) => {
      if (!ref.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);
  return (
    <div ref={ref} className="channel-overflow"
      onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          e.stopPropagation();
          setOpen(false);
          ref.current?.querySelector("button")?.focus();
        }
      }}>
      <ChannelOptionButton data-testid="channel-more" label={t("moreChannelActions")} title={t("moreChannelActions")}
        active={active || open} aria-expanded={open} aria-controls={open ? "channel-options" : undefined} aria-pressed={undefined}
        icon={<MoreHorizontal size={18} />} onClick={(event) => {
          event.currentTarget.focus();
          setOpen(!open);
        }} />
      {open && <div id="channel-options" className="channel-overflow-options">
        <button type="button" data-testid="channel-pinned" aria-controls="pinned-panel"
          onClick={() => { setOpen(false); onPins(); }}><PinIcon />{t("viewPinnedMessages")}</button>
        <button type="button" data-testid="channel-files" aria-controls="conversation-files-panel"
          onClick={() => { setOpen(false); onFiles(); }}><PaperclipIcon size={16} />{t("viewFiles")}</button>
      </div>}
    </div>
  );
}
