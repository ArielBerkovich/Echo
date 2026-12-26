import { honorsNotificationsKey } from "../components/HonorsNotifications.js";
import { honorsRecipientsKey } from "../components/HonorsNameMarker.js";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api.js";
import { getSocket } from "../socket.js";
import { notificationPreview, notificationsActive, showNotification } from "./notify.js";
import { playIncomingMessageSound } from "./messageSounds.js";
import { queryKeys } from "./queryClient.js";
import { appendReplyParticipant } from "./replyParticipants.js";
import { useI18n } from "./i18n.js";

// Owns the real-time layer: socket listeners (message:new, activity:bump,
// reconnect, emoji:new, user:new, presence), the live Activity-badge counts,
// and the refs that let stable listeners read fresh state.
// App passes in the workspace state it reads plus the setters/helpers it calls.
export function useRealtime({
  user,
  activeChannel,
  channels,
  dms,
  starredIds,
  setChannels,
  setAllChannels,
  setDms,
  setUsers,
  setCustomEmojis,
  setSavedIds,
  setStarredIds,
  setStarredChannelIds,
  setActiveChannel,
  setWorkspace,
  jumpToMessage,
  setProfileUser,
  refreshChannels,
  refreshDms,
  onAuthInvalid,
}) {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  // Activity badge counts follow server acknowledgments of visible sources.
  const [activityUnread, setActivityUnread] = useState({});
  const [activityThreadUnread, setActivityThreadUnread] = useState({});
  const [onlineIds, setOnlineIds] = useState(() => new Set()); // ids of users currently connected
  const [connectionStatus, setConnectionStatus] = useState("online");
  const [recoveryEpoch, setRecoveryEpoch] = useState(0);
  const jumpToMessageRef = useRef(jumpToMessage);
  jumpToMessageRef.current = jumpToMessage;
  useEffect(() => {
    if (user) queryClient.fetchQuery({ queryKey: queryKeys.notificationSettings, queryFn: api.getNotificationSettings }).catch(() => {});
  }, [user?.id, queryClient]);

  // Mirror state into refs so the stable socket listeners read current values.
  const activeRef = useRef(null);
  const channelsRef = useRef([]);
  const dmsRef = useRef([]);
  const starredRef = useRef(new Set());
  useEffect(() => void (activeRef.current = activeChannel), [activeChannel]);
  useEffect(() => void (channelsRef.current = channels), [channels]);
  useEffect(() => void (dmsRef.current = dms), [dms]);
  useEffect(() => void (starredRef.current = starredIds || new Set()), [starredIds]);

  function mergeUser(userList, updated) {
    return userList.map((u) => (u.id === updated.id ? { ...u, ...updated } : u));
  }

  // Rebuild the badge counts from a fresh activity feed (server is the truth).
  function syncActivity(items) {
    const byChannel = {};
    const byThread = {};
    for (const it of items) {
      if (!it.unread) continue;
      if (it.threadId) byThread[it.threadId] = (byThread[it.threadId] || 0) + 1;
      else byChannel[it.channelId] = (byChannel[it.channelId] || 0) + 1;
    }
    setActivityUnread(byChannel);
    setActivityThreadUnread(byThread);
  }
  // Socket.IO restores the transport after a server restart, but transport
  // recovery alone is not enough: events may have been missed and public
  // channel previews are not among the rooms the server automatically rejoins.
  // Reconcile server-backed state before declaring the app healthy again.
  useEffect(() => {
    if (!user) return;
    const socket = getSocket();
    let cancelled = false;
    let retryTimer = null;
    let retryDelay = 1000;
    let needsRecovery = false;
    let hasConnected = socket.connected;
    let recoveryRun = 0;

    const scheduleReconnect = () => {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        if (!cancelled && !socket.connected) socket.connect();
      }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 10000);
    };

    const recover = async () => {
      const run = ++recoveryRun;
      setConnectionStatus("recovering");

      // Explicitly rejoin the active room. This is required for previews of
      // public channels and harmless for channels joined during server setup.
      if (activeRef.current?.id) socket.emit("channel:join", activeRef.current.id);

      const results = await Promise.allSettled([
        api.listAllUsers(),
        api.listChannels(),
        api.listDms(),
        api.listEmojis(),
        api.getActivity(),
        api.getSaved(),
        api.getStarred(),
      ]);
      if (cancelled || run !== recoveryRun) return;

      if (results[0].status === "fulfilled") setUsers(results[0].value);
      if (results[1].status === "fulfilled") setChannels(results[1].value.channels || []);
      if (results[2].status === "fulfilled") setDms(results[2].value.conversations || []);
      if (results[3].status === "fulfilled") setCustomEmojis(results[3].value.emojis || []);
      if (results[4].status === "fulfilled") syncActivity(results[4].value.items || []);
      if (results[5].status === "fulfilled") {
        setSavedIds?.(new Set((results[5].value.items || []).map((item) => item.id)));
      }
      if (results[6].status === "fulfilled") setStarredIds?.(new Set(results[6].value.starredIds || []));
      if (results[6].status === "fulfilled") setStarredChannelIds?.(new Set(results[6].value.starredChannelIds || []));

      // Consumers use this to reconcile data local to the active view, such as
      // message history and an open thread.
      setRecoveryEpoch((epoch) => epoch + 1);
      const authFailure = results.some(
        (result) => result.status === "rejected" && result.reason?.status === 401
      );
      if (authFailure) {
        setConnectionStatus("auth-error");
        onAuthInvalid?.();
      } else if (!socket.connected) {
        setConnectionStatus("reconnecting");
      } else if (results.every((result) => result.status === "fulfilled")) {
        setConnectionStatus("online");
      } else {
        // The socket can come up slightly before every HTTP dependency/proxy is
        // ready. Stay in recovery and try the reconciliation again.
        setConnectionStatus("recovering");
        clearTimeout(retryTimer);
        retryTimer = setTimeout(recover, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 10000);
      }
    };

    const onConnect = () => {
      void queryClient.invalidateQueries({ queryKey: honorsRecipientsKey });
      void queryClient.invalidateQueries({ queryKey: honorsNotificationsKey });
      clearTimeout(retryTimer);
      retryDelay = 1000;
      hasConnected = true;
      if (needsRecovery) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.mentionGroups });
        void queryClient.invalidateQueries({ queryKey: queryKeys.notificationSettings });
        needsRecovery = false;
        recover();
      } else {
        setConnectionStatus("online");
      }
    };
    const onDisconnect = () => {
      needsRecovery = true;
      setOnlineIds(new Set());
      setConnectionStatus("reconnecting");
    };
    const onConnectError = (error) => {
      if (error?.data?.code === "AUTH_INVALID") {
        setConnectionStatus("auth-error");
        onAuthInvalid?.();
        return;
      }
      // A failed first handshake is still the initial connection, not a
      // reconnection. Reserve the outage banner for a socket that was online
      // and subsequently dropped.
      if (hasConnected) {
        needsRecovery = true;
        setConnectionStatus("reconnecting");
      } else {
        setConnectionStatus("connecting");
      }
      // Socket.IO does not automatically retry when middleware rejects a
      // handshake, so retry temporary startup/database failures ourselves.
      scheduleReconnect();
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    if (socket.connected) setConnectionStatus("online");
    else setConnectionStatus("connecting");

    return () => {
      cancelled = true;
      recoveryRun += 1;
      clearTimeout(retryTimer);
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
    };
  }, [user]);

  // Live-append workspace-wide additions: custom emoji and newly registered
  // users (so they're searchable / @mentionable without a refresh).
  useEffect(() => {
    if (!user) return;
    const socket = getSocket();
    const onEmoji = (emoji) =>
      setCustomEmojis((prev) => (prev.some((e) => e.id === emoji.id) ? prev : [...prev, emoji]));
    const onNewUser = (u) =>
      setUsers((prev) => (prev.some((x) => x.id === u.id) ? prev : [...prev, u]));
    const onUserUpdate = ({ user: updated } = {}) => {
      if (!updated?.id) return;
      setUsers((prev) => mergeUser(prev, updated));
      setDms((prev) =>
        prev.map((dm) =>
          dm.withUser?.id === updated.id ? { ...dm, withUser: { ...dm.withUser, ...updated } } : dm
        )
      );
      setActiveChannel((prev) =>
        prev?.type === "dm" && prev.dmUserId === updated.id
          ? { ...prev, dmName: updated.displayName }
          : prev
      );
      setProfileUser?.((prev) => (prev?.id === updated.id ? { ...prev, ...updated } : prev));
    };
    const onPresence = ({ online } = {}) => setOnlineIds(new Set(online || []));
    const mergeChannel = (prev, updated) => {
      const exists = prev.some((c) => c.id === updated.id);
      const isVisible = updated.type === "public" || (updated.type === "app" && !!window.echoDesktopApps && (updated.appVisibility === "public" || (updated.members || []).includes(user.id))) || (
        updated.type === "private" && (updated.members || []).some((memberId) => String(memberId) === String(user.id))
      );
      if (!isVisible || updated.isArchived) {
        return prev.filter((c) => c.id !== updated.id);
      }
      const next = exists
        ? prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c))
        : [...prev, updated];
      return next.sort((a, b) => a.name.localeCompare(b.name));
    };
    const onChannelUpdate = ({ channel: updated } = {}) => {
      if (!updated?.id || (updated.type === "app" && !window.echoDesktopApps)) return;
      setChannels((prev) => (updated.members || []).includes(user.id) ? mergeChannel(prev, updated) : prev.filter((c) => c.id !== updated.id));
      void queryClient.invalidateQueries({ queryKey: ["channels", "catalog"] });
      setAllChannels?.((prev) => mergeChannel(prev, updated));
      setActiveChannel((prev) => (prev?.id === updated.id ? { ...prev, ...updated } : prev));
    };
    const onChannelCatalog = ({ channel: updated } = {}) => {
      if (!updated?.id || (updated.type === "app" && !window.echoDesktopApps)) return;
      setAllChannels?.((prev) => mergeChannel(prev, updated));
      void queryClient.invalidateQueries({ queryKey: ["channels", "catalog"] });
      if (updated.isArchived) {
        setChannels((prev) => prev.filter((channel) => channel.id !== updated.id));
      }
      setActiveChannel((prev) => (prev?.id === updated.id ? { ...prev, ...updated } : prev));
    };
    // Added to a channel by someone else — pull it into the sidebar live.
    const onChannelAdded = () => refreshChannels();
    // Removed from a channel by its creator — drop it from the sidebar, while
    // keeping an open channel view as a read-only preview.
    const onChannelRemoved = ({ channelId, channelType, deleted } = {}) => {
      if (channelType === "app" && !window.echoDesktopApps) return;
      if (deleted) {
        setAllChannels?.(prev => prev.filter(channel => channel.id !== channelId));
        setChannels(prev => prev.filter(channel => channel.id !== channelId));
        void queryClient.invalidateQueries({ queryKey: ["channels", "catalog"] });
      }
      if (channelId && setStarredChannelIds) {
        setStarredChannelIds((previous) => {
          if (!previous.has(channelId)) return previous;
          const next = new Set(previous);
          next.delete(channelId);
          return next;
        });
      }
      if (activeRef.current?.id === channelId) {
        setActiveChannel((previous) => previous && previous.id === channelId
          ? (deleted || (previous.type === "app" && previous.appVisibility === "private") ? null : { ...previous, members: (previous.members || []).filter((memberId) => String(memberId) !== String(user.id)) })
          : previous);
      }
      refreshChannels();
    };
    const onStarredUpdate = ({ channelId, starred } = {}) => {
      if (!channelId || !setStarredChannelIds) return;
      setStarredChannelIds((previous) => {
        const next = new Set(previous);
        if (starred) next.add(channelId);
        else next.delete(channelId);
        return next;
      });
    };
    const onWorkspaceUpdate = ({ workspace } = {}) => {
      if (!workspace) return;
      setWorkspace(workspace);
      refreshChannels();
      void queryClient.invalidateQueries({ queryKey: ["channels", "catalog"] });
    };
    const onGroupsChanged = () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.mentionGroups });
    };
    socket.on("groups:changed", onGroupsChanged);
    socket.on("emoji:new", onEmoji);
    socket.on("user:new", onNewUser);
    socket.on("user:update", onUserUpdate);
    socket.on("user:identity-changed", onUserUpdate);
    socket.on("presence", onPresence);
    socket.on("channel:update", onChannelUpdate);
    socket.on("channel:catalog", onChannelCatalog);
    socket.on("channel:added", onChannelAdded);
    socket.on("channel:removed", onChannelRemoved);
    socket.on("starred:update", onStarredUpdate);
    socket.on("workspace:update", onWorkspaceUpdate);
    return () => {
      socket.off("groups:changed", onGroupsChanged);
      socket.off("emoji:new", onEmoji);
      socket.off("user:new", onNewUser);
      socket.off("user:update", onUserUpdate);
      socket.off("user:identity-changed", onUserUpdate);
      socket.off("presence", onPresence);
      socket.off("channel:update", onChannelUpdate);
      socket.off("channel:catalog", onChannelCatalog);
      socket.off("channel:added", onChannelAdded);
      socket.off("channel:removed", onChannelRemoved);
      socket.off("starred:update", onStarredUpdate);
      socket.off("workspace:update", onWorkspaceUpdate);
    };
  }, [user]);

  // Incoming messages: sidebar unread, DM reordering, and the activity badge.
  // Plus activity re-sync on bump/reconnect.
  useEffect(() => {
    if (!user) return;
    const escaped = user.username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const mentionRe = new RegExp(`@${escaped}\\b`, "i");
    const socket = getSocket();

    // Replayed socket deliveries must not increment counts or notify twice.
    const recentMessages = new Set<string>();
    const onMessage = (msg) => {
      if (msg.id) {
        if (recentMessages.has(msg.id)) return;
        recentMessages.add(msg.id);
        if (recentMessages.size > 512) recentMessages.delete(recentMessages.values().next().value);
      }
      const mine = msg.author?.id === user.id;
      const active = activeRef.current;
      const viewingHere = !!active && msg.channelId === active.id && !document.hidden;
      const inChannels = channelsRef.current.some((c) => c.id === msg.channelId);
      const inDms = dmsRef.current.some((d) => d.id === msg.channelId);
      let notificationShown = false;

      queryClient.setQueryData(queryKeys.messages(msg.channelId), (history) => {
        if (!history?.messages) return history;
        const messages = msg.parentId
          ? history.messages.map((message) =>
              message.id === msg.parentId
                ? {
                  ...message,
                  replyCount: (message.replyCount || 0) + 1,
                  lastReplyAt: msg.createdAt,
                  replyParticipantIds: appendReplyParticipant(message.replyParticipantIds, msg.author?.id),
                }
                : message
            )
          : [...history.messages, msg];
        return { ...history, messages };
      });

      const newUnread = msg.kind !== "system" && !mine && !viewingHere;
      const mentionDelta = msg.mentionedUserIds?.includes(user.id) ? 1 : 0;
      // Channel sidebar: bump unread locally (no refetch).
      if (inChannels && newUnread) {
        setChannels((prev) =>
          prev.map((c) => (c.id === msg.channelId ? {
            ...c,
            unread: (c.unread || 0) + 1,
            unreadMentions: (c.unreadMentions || 0) + mentionDelta,
          } : c))
        );
      }

      // DM list: update preview, recency, and unread locally; move to the top.
      if (inDms) {
        setDms((prev) => {
          const i = prev.findIndex((d) => d.id === msg.channelId);
          if (i < 0) return prev;
          const d = prev[i];
          const updated = {
            ...d,
            lastAt: msg.createdAt,
            lastBody: msg.body,
            lastFromMe: mine,
            unread: (d.unread || 0) + Number(newUnread),
            unreadMentions: (d.unreadMentions || 0) + (newUnread ? mentionDelta : 0),
          };
          return [updated, ...prev.filter((_, idx) => idx !== i)];
        });
      }

      // A conversation we don't track yet (new DM, or just added to a channel) —
      // fetch once to pick it up. Rare, so no storm.
      if (!mine && !viewingHere && !inChannels && !inDms) {
        refreshDms();
        refreshChannels();
      }

      const body = msg.body || "";
      const personallyMentioned =
        (msg.mentionedUserIds || []).includes(user.id) || mentionRe.test(body);
      const broadcastsAll =
        inChannels && (msg.mentionsEveryone === true || /@everyone\b/i.test(body));
      const mentionsMe = personallyMentioned || broadcastsAll;

      // Desktop notification — Starred DMs, and channel @mentions.
      // Skipped if you're already focused on that conversation.
      const notificationSettings = queryClient.getQueryData(queryKeys.notificationSettings);
      const conversationRule = notificationSettings?.conversations?.[msg.channelId] || "default";
      const groupDm = inDms && !!dmsRef.current.find((d) => d.id === msg.channelId)?.isGroup;
      const effectiveRule = conversationRule === "default"
        ? (inChannels || groupDm ? notificationSettings?.defaults || "mentions" : "all")
        : conversationRule;
      const followsThread = !!msg.parentId && (notificationSettings?.followedThreads || []).includes(msg.parentId);
      const mutesThread = !!msg.parentId && (notificationSettings?.mutedThreads || []).includes(msg.parentId);
      const normalNotification = (inChannels || groupDm)
        ? effectiveRule === "all" || (effectiveRule === "mentions" && mentionsMe)
        : effectiveRule !== "mute";
      const mentionedInUnmutedConversation = personallyMentioned && effectiveRule !== "mute";
      const shouldNotify = followsThread || (mutesThread
        ? mentionedInUnmutedConversation
        : normalNotification);
      if (!mine && msg.kind !== "system" && shouldNotify && notificationsActive()) {
        const alwaysDisplay = notificationSettings?.display === "always";
        const focusedHere = !!active && msg.channelId === active.id && document.hasFocus();
        const shouldDisplay = alwaysDisplay || (!document.hasFocus() && !focusedHere);
        if (shouldDisplay) {
          const sender = msg.author?.displayName || t("unknownSender");
          const preview = notificationPreview(msg.body) || t("sentAttachment");
          if (inDms) {
            const dm = dmsRef.current.find((d) => d.id === msg.channelId);
            const starred = dm && starredRef.current.has(dm.withUser.id);
            notificationShown = showNotification(starred ? `⭐ ${sender} · ${t("starredMessage")}` : `${t("messageFrom")} ${sender}`, {
              body: preview,
              tag: msg.channelId,
              always: alwaysDisplay,
              onClick: () => {
                jumpToMessageRef.current?.({
                  channelId: msg.channelId,
                  messageId: msg.id,
                  threadId: msg.parentId || undefined,
                  channelType: "dm",
                });
              },
            }) || notificationShown;
          } else if (inChannels) {
            const ch = channelsRef.current.find((c) => c.id === msg.channelId);
            notificationShown = showNotification(`${t("mentionFrom")} ${sender}`, {
              body: `${ch?.name ? `#${ch.name} · ` : ""}${preview}`,
              tag: msg.channelId,
              always: alwaysDisplay,
              onClick: () => {
                jumpToMessageRef.current?.({
                  channelId: msg.channelId,
                  messageId: msg.id,
                  threadId: msg.parentId || undefined,
                  channelType: ch?.type,
                  channelName: ch?.name,
                });
              },
            }) || notificationShown;
          }
        }
      }
      if (notificationShown) playIncomingMessageSound();
    };
    socket.on("message:new", onMessage);

    // Edits, deletes and reads on another device can change historical counts.
    // Coalesce bursts and skip conversations without an outstanding badge.
    let channelsTimer, dmsTimer;
    const reconcileUnread = ({ channelId }) => {
      if (!channelsTimer && channelsRef.current.some((c) => c.id === channelId && c.unread)) {
        channelsTimer = setTimeout(() => { channelsTimer = null; refreshChannels(); }, 150);
      }
      if (!dmsTimer && dmsRef.current.some((d) => d.id === channelId && d.unread)) {
        dmsTimer = setTimeout(() => { dmsTimer = null; refreshDms(); }, 150);
      }
    };
    const refreshRules = () => queryClient.invalidateQueries({ queryKey: queryKeys.notificationSettings });
    socket.on("message:update", reconcileUnread);
    socket.on("message:deleted", reconcileUnread);
    socket.on("conversation:read", reconcileUnread);
    socket.on("notification-settings:changed", refreshRules);

    const onHonorsAward = ({ award } = {}) => {
      if (!award?.medal) return;
      const artwork = `data:image/svg+xml,${encodeURIComponent(award.medal.artwork || "")}`;
      void queryClient.invalidateQueries({ queryKey: honorsNotificationsKey });
      showNotification(`Echo Honors · ${award.medal.name}`, {
        body: `Awarded by ${award.awardedBy?.displayName || "a medal giver"}\n${award.recognitionMessage || ""}`,
        icon: artwork,
        tag: `honors-${award._id || award.id || Date.now()}`,
        onClick: () => window.dispatchEvent(new CustomEvent("echo:honors-open", { detail: award })),
      });
    };
    socket.on("honors:award", onHonorsAward);
    const refreshHonorsRecipients = () => {
      void queryClient.invalidateQueries({ queryKey: honorsRecipientsKey });
      void queryClient.invalidateQueries({ queryKey: honorsNotificationsKey });
    };
    socket.on("honors:recipients-changed", refreshHonorsRecipients);
    const refreshHonorsNotifications = () => void queryClient.invalidateQueries({ queryKey: honorsNotificationsKey });
    socket.on("honors:notification-seen", refreshHonorsNotifications);
    const onHonorsRevoked = ({ awardId }) => {
      refreshHonorsNotifications();
      window.dispatchEvent(new CustomEvent("echo:honors-revoked", { detail: { awardId } }));
    };
    socket.on("honors:revoked", onHonorsRevoked);

    const onThreadFollow = ({ threadId, following, muted }) => {
      queryClient.setQueryData(queryKeys.notificationSettings, (previous) => previous ? {
        ...previous,
        followedThreads: following
          ? [...new Set([...(previous.followedThreads || []), threadId])]
          : (previous.followedThreads || []).filter((id) => id !== threadId),
        mutedThreads: muted
          ? [...new Set([...(previous.mutedThreads || []), threadId])]
          : (previous.mutedThreads || []).filter((id) => id !== threadId),
      } : previous);
    };
    socket.on("thread:follow", onThreadFollow);

    // Server flags a message as "activity" for us — re-sync the badge (works even
    // for mentions in channels we haven't joined, where no message:new arrives).
    const onActivityBump = () => {
      // Invalidate instead of joining an in-flight fetch: that fetch may have
      // started before this new activity existed and would lose the bump.
      queryClient.invalidateQueries({ queryKey: queryKeys.activity }).catch(() => {});
    };
    socket.on("activity:bump", onActivityBump);
    socket.on("channel:catalog", onActivityBump);

    return () => {
      socket.off("message:new", onMessage);
      clearTimeout(channelsTimer);
      clearTimeout(dmsTimer);
      socket.off("message:update", reconcileUnread);
      socket.off("message:deleted", reconcileUnread);
      socket.off("conversation:read", reconcileUnread);
      socket.off("notification-settings:changed", refreshRules);
      socket.off("honors:award", onHonorsAward);
      socket.off("honors:recipients-changed", refreshHonorsRecipients);
      socket.off("honors:revoked", onHonorsRevoked);
      socket.off("honors:notification-seen", refreshHonorsNotifications);
      socket.off("thread:follow", onThreadFollow);
      socket.off("activity:bump", onActivityBump);
      socket.off("channel:catalog", onActivityBump);
    };
  }, [user, t]);

  const activityBadge =
    Object.values(activityUnread).reduce((s, n) => s + n, 0) +
    Object.values(activityThreadUnread).reduce((s, n) => s + n, 0);

  return {
    activityBadge,
    onlineIds,
    connectionStatus,
    recoveryEpoch,
    syncActivity,
  };
}
