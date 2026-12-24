import CalendarReminderNotifications from "./components/CalendarReminderNotifications.js";
import { RemindersProvider } from "./components/Reminders.js";
import HonorsNotifications from "./components/HonorsNotifications.js";
import { HonorsRecipientsContext, honorsRecipientsKey } from "./components/HonorsNameMarker.js";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import { api, consumeRhssoCallback, getToken, restoreNativeToken, setToken, subscribeAuthExpired } from "./api.js";
import { disconnectSocket } from "./socket.js";
import { clearDraftAttachments } from "./lib/attachmentStore.js";
import { useRealtime } from "./lib/useRealtime.js";
import { useAnnualCelebration } from "./lib/useAnnualCelebration.js";
import { useActivityReads } from "./lib/useActivityReads.js";
import Login from "./components/Login.js";
import ForcePasswordReset from "./components/ForcePasswordReset.js";
import ProfileCompletionModal from "./components/ProfileCompletionModal.js";
import WorkspaceNavigation from "./components/WorkspaceNavigation.js";
import WorkspaceOverlays from "./components/WorkspaceOverlays.js";
import WorkspaceContent from "./components/WorkspaceContent.js";
import Modal, { ModalActions } from "./components/Modal.js";
import { Button } from "./components/Button.js";
import SessionExpiredDialog from "./components/SessionExpiredDialog.js";
import AnimatedLoadingLabel from "./components/AnimatedLoadingLabel.jsx";
import { readJson, readString, writeJson, writeString } from "./lib/storage.js";
import { notifyPermission, notifySupported, requestNotifyPermission, setNotifyPref } from "./lib/notify.js";
import { BUILT_IN_GIT_EMOJIS } from "./lib/gitEmojis.js";
import { THEMES, useThemePreferences } from "./lib/useThemePreferences.js";
import { useI18n } from "./lib/i18n.js";
import { languageDirection } from "./lib/languages.js";
import { useConversationCache } from "./lib/useConversationCache.js";
import { useWorkspaceQueries, workspaceKeys } from "./lib/useWorkspaceQueries.js";
import { queryKeys } from "./lib/queryClient.js";
import { currentRoute, workspacePath } from "./lib/workspaceRoutes.js";
import { installMessageSoundUnlock } from "./lib/messageSounds.js";
import { getKeyboardHotkeys, isEditableTarget } from "./lib/keyboardShortcuts.js";
import {
  addRecentConversation,
  MAX_RECENT_CONVERSATIONS,
  normalizeRecents,
  recentForConversation,
} from "./lib/recentConversations.js";
import { useHotkeys } from "react-hotkeys-hook";
import AppErrorBoundary from "./components/AppErrorBoundary.js";

const BirthdayCelebration = lazy(() => import("./components/BirthdayCelebration.js"));

const HIDDEN_KEY = "echo.hiddenChannels";
function loadHidden() {
  const value = readJson(HIDDEN_KEY, []);
  return new Set(Array.isArray(value) ? value.filter((id) => typeof id === "string") : []);
}

const RECENTS_KEY = "echo.recentSearches";
const RECENTS_KEY_PREFIX = "echo.recentSearches.user.";
const CONNECTION_BANNER_DELAY_MS = 1000;
const GLOBAL_HOTKEY_OPTIONS = {
  preventDefault: true,
  enableOnFormTags: true,
  enableOnContentEditable: true,
};

function isMobileViewport() {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 760px)").matches;
}

function recentStorageKey(userId) {
  return `${RECENTS_KEY_PREFIX}${userId}`;
}

function isGroupDmChannel(channel) {
  return channel?.type === "dm"
    && (channel.members?.length > 2 || channel.participants?.length > 2);
}

export default function App() {
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const [initialRoute] = useState(() => currentRoute(location));
  const [rhssoError] = useState(() => consumeRhssoCallback());
  const [user, setUser] = useState(null);
  const { data: honorsRecipients } = useQuery({
    queryKey: honorsRecipientsKey,
    queryFn: api.getHonorsRecipients,
    enabled: !!user,
  });
  const honorsRecipientIds = useMemo(() => new Set<string>(honorsRecipients?.recipientIds ?? []), [honorsRecipients]);
  const [celebrations, setCelebrations] = useState<Array<{ kind: "birthday" | "anniversary"; age: number | null }>>([]);
  const [loading, setLoading] = useState(true);
  const [startupUnavailable, setStartupUnavailable] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [allChannels, setAllChannels] = useState([]); // bounded cache of public channel summaries
  const [catalogCounts, setCatalogCounts] = useState(null);
  const [activeChannel, setActiveChannel] = useState(null);
  const [recents, setRecents] = useState([]);
  const [showCreate, setShowCreate] = useState(false);
  const [showDesktopChannelNotice, setShowDesktopChannelNotice] = useState(false);
  const [showNewMessage, setShowNewMessage] = useState(false);
  const [showAddPeople, setShowAddPeople] = useState(false);
  const [showAddEmoji, setShowAddEmoji] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showApiDocs, setShowApiDocs] = useState(initialRoute.overlay === "api-docs"); // REST API reference page
  const [groupToOpen, setGroupToOpen] = useState(null);
  const [profileUser, setProfileUser] = useState(null); // user whose profile card is open
  const [hidden, setHidden] = useState(loadHidden); // hidden channel ids
  const [view, setViewState] = useState(initialRoute.view); // home | browse | groups | dms | activity | saved | settings
  const {
    channels,
    setChannels,
    channelsQuery,
    dms,
    setDms,
    dmsQuery,
    users,
    setUsers,
    usersQuery,
    workspace,
    setWorkspace,
    workspaceQuery,
    customEmojis,
    setCustomEmojis,
    savedIds,
    setSavedIds,
    starredIds,
    setStarredIds,
    starredChannelIds,
    setStarredChannelIds,
    activityItems,
  } = useWorkspaceQueries(!!user);
  useActivityReads(user?.id, activityItems);
  const [navOpen, setNavOpen] = useState(false); // mobile: rail+sidebar drawer open?
  const [showTour, setShowTour] = useState(false); // first-run walkthrough
  const [composerFocusRequest, setComposerFocusRequest] = useState(0);
  const historyEntriesRef = useRef([{ key: location.key, path: `${location.pathname}${location.search}${location.hash}` }]);
  const historyIndexRef = useRef(0);
  const [historyBounds, setHistoryBounds] = useState({ back: false, forward: false });

  useEffect(() => {
    const entries = historyEntriesRef.current;
    if (navigationType === "PUSH") {
      entries.splice(historyIndexRef.current + 1);
      entries.push({ key: location.key, path: `${location.pathname}${location.search}${location.hash}` });
      historyIndexRef.current = entries.length - 1;
    } else if (navigationType === "REPLACE") {
      entries[historyIndexRef.current] = { key: location.key, path: `${location.pathname}${location.search}${location.hash}` };
    } else {
      const index = entries.findIndex((entry) => entry.key === location.key);
      if (index >= 0) historyIndexRef.current = index;
    }
    setHistoryBounds({
      back: historyIndexRef.current > 0,
      forward: historyIndexRef.current < entries.length - 1,
    });
  }, [location.key, location.pathname, location.search, location.hash, navigationType]);

  const navigateBack = useCallback(() => {
    if (historyIndexRef.current > 0) {
      historyIndexRef.current -= 1;
      setHistoryBounds({ back: historyIndexRef.current > 0, forward: true });
      navigate(historyEntriesRef.current[historyIndexRef.current].path, { replace: true });
    }
  }, [navigate]);
  const navigateForward = useCallback(() => {
    if (historyIndexRef.current < historyEntriesRef.current.length - 1) {
      historyIndexRef.current += 1;
      setHistoryBounds({
        back: historyIndexRef.current > 0,
        forward: historyIndexRef.current < historyEntriesRef.current.length - 1,
      });
      navigate(historyEntriesRef.current[historyIndexRef.current].path, { replace: true });
    }
  }, [navigate]);

  useEffect(() => subscribeAuthExpired(() => setSessionExpired(true)), []);
  useEffect(() => {
    // Explicitly close realtime connections before Playwright/browser teardown
    // so a page with an active WebSocket does not keep the context alive.
    window.addEventListener("beforeunload", disconnectSocket);
    return () => window.removeEventListener("beforeunload", disconnectSocket);
  }, []);
  const { theme, setTheme, mode, setMode, toggleMode } = useThemePreferences();
  const { language, t } = useI18n();
  const effectiveDirection = languageDirection(language);
  useEffect(() => {
    document.documentElement.dir = effectiveDirection;
    document.documentElement.dataset.interfaceDirection = effectiveDirection;
  }, [effectiveDirection, language]);
  const {
    scrollStates,
    cacheMessages,
    getCachedMessages,
    rememberScrollState,
    clearScrollState,
    prefetchMessages,
  } = useConversationCache(user?.id);
  const [jumpMessageId, setJumpMessageId] = useState(null); // message to scroll to + highlight
  const [searchQuery, setSearchQuery] = useState(initialRoute.searchQuery); // active message-search query (results pane)
  const [locationRestored, setLocationRestored] = useState(false);
  const [openThreadReq, setOpenThreadReq] = useState(null); // { channelId, rootId, messageId } — thread to open after a jump
  const [scrollToBottomTarget, setScrollToBottomTarget] = useState(null); // { id, channelId } pinned-open request
  const [toast, setToast] = useState(null); // transient notice (e.g. no access)
  const [connectionBannerVisible, setConnectionBannerVisible] = useState(false);
  const searchRef = useRef(null);
  const channelViewRef = useRef(null);

  useEffect(() => installMessageSoundUnlock(), []);

  useEffect(() => {
    document.title = workspace?.name && workspace.name !== "Echo" ? `Echo · ${workspace.name}` : "Echo";
  }, [workspace?.name]);
  const markReadAtRef = useRef({}); // channelId -> last markRead time (throttle)
  const markReadTimerRef = useRef({}); // channelId -> trailing markRead timer
  useEffect(() => () => {
    Object.values(markReadTimerRef.current).forEach(clearTimeout);
    markReadTimerRef.current = {};
    markReadAtRef.current = {};
  }, [user?.id]);
  const restoredRef = useRef(false); // have we restored the saved location yet?
  const restoredUserRef = useRef(null);
  const navDuringRestoreRef = useRef(false); // user navigated before the initial restore finished
  const viewRef = useRef(view);
  const activeChannelRef = useRef(activeChannel);

  const hotkeyOptions = { ...GLOBAL_HOTKEY_OPTIONS, enabled: !!user };
  useHotkeys(getKeyboardHotkeys("focus-search"), () => searchRef.current?.focus(), hotkeyOptions, [user]);
  useHotkeys(getKeyboardHotkeys("open-switcher"), () => searchRef.current?.openSwitcher(), hotkeyOptions, [user]);
  useHotkeys(getKeyboardHotkeys("new-message"), () => handleStartConversation(), hotkeyOptions, [user]);
  useHotkeys(getKeyboardHotkeys("browse-channels"), () => handleBrowseChannels(), hotkeyOptions, [user]);
  useHotkeys(getKeyboardHotkeys("create-channel"), () => setShowCreate(true), hotkeyOptions, [user]);
  useHotkeys(getKeyboardHotkeys("focus-composer"), (event) => {
    if (isEditableTarget(event.target) || !activeChannel) return;
    setComposerFocusRequest((request) => request + 1);
  }, hotkeyOptions, [user, activeChannel]);
  useHotkeys(getKeyboardHotkeys("go-home"), () => handleViewSelect("home"), hotkeyOptions, [user]);
  useHotkeys(getKeyboardHotkeys("go-dms"), () => handleViewSelect("dms"), hotkeyOptions, [user]);
  useHotkeys(getKeyboardHotkeys("go-activity"), () => handleViewSelect("activity"), hotkeyOptions, [user]);
  useHotkeys(getKeyboardHotkeys("go-saved"), () => handleViewSelect("saved"), hotkeyOptions, [user]);
  useHotkeys(getKeyboardHotkeys("open-settings"), () => openSettings(), hotkeyOptions, [user]);
  useEffect(() => {
    const onKeyDown = (event) => {
      const back = (event.altKey && (event.key === "ArrowLeft" || event.key === "Left" || event.code === "ArrowLeft")) || (event.metaKey && event.key === "[");
      const forward = (event.altKey && (event.key === "ArrowRight" || event.key === "Right" || event.code === "ArrowRight")) || (event.metaKey && event.key === "]");
      const canGoBack = historyIndexRef.current > 0;
      const canGoForward = historyIndexRef.current < historyEntriesRef.current.length - 1;
      // History navigation remains available while the composer is focused,
      // but leave regular editing keys and unavailable shortcuts alone.
      if (isEditableTarget(event.target) && !(back && canGoBack) && !(forward && canGoForward)) return;
      if (back && canGoBack) {
        event.preventDefault();
        navigateBack();
      } else if (forward && canGoForward) {
        event.preventDefault();
        navigateForward();
      }
    };
    const onMouseUp = (event) => {
      if (isEditableTarget(event.target)) return;
      if (event.button === 3 && historyIndexRef.current > 0) navigateBack();
      if (event.button === 4 && historyIndexRef.current < historyEntriesRef.current.length - 1) navigateForward();
    };
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("mouseup", onMouseUp, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("mouseup", onMouseUp, true);
    };
  }, [navigateBack, navigateForward]);

  // Echo's own images should not become native drag sources. This keeps
  // logos, avatars, and message images from being dropped into the composer;
  // files dragged from outside the app still arrive through the file-drop
  // handlers.
  useEffect(() => {
    function preventInternalImageDrag(event) {
      if (event.target instanceof HTMLImageElement) event.preventDefault();
    }

    document.addEventListener("dragstart", preventInternalImageDrag, true);
    return () => document.removeEventListener("dragstart", preventInternalImageDrag, true);
  }, []);

  useEffect(() => void (viewRef.current = view), [view]);
  useEffect(() => void (activeChannelRef.current = activeChannel), [activeChannel]);

  // Recents are a client-side cache. Scope them to the signed-in account and
  // reconcile old entries against the current server snapshot so a deployment
  // reset cannot leave deleted users or channels in the search UI.
  useEffect(() => {
    if (!user || !channelsQuery.isSuccess || !dmsQuery.isSuccess || !usersQuery.isSuccess) return;
    const scopedKey = recentStorageKey(user.id);
    const scopedValue = readJson(scopedKey, null);
    const legacyValue = scopedValue === null ? readJson(RECENTS_KEY, []) : scopedValue;
    const knownChannelIds = new Set([...channels, ...allChannels].map((channel) => channel.id));
    const knownDmIds = new Set(dms.map((conversation) => conversation.id));
    const knownUserIds = new Set(users.map((candidate) => candidate.id));
    const next = normalizeRecents(legacyValue)
      .filter((recent) =>
        recent.type === "channel"
          ? knownChannelIds.has(recent.id)
          : recent.type === "dm"
            ? knownDmIds.has(recent.id)
            : knownUserIds.has(recent.id)
      )
      .slice(0, MAX_RECENT_CONVERSATIONS);
    setRecents(next);
    writeJson(scopedKey, next);
    if (scopedValue === null && readString(RECENTS_KEY, null) !== null) writeString(RECENTS_KEY, null);
  }, [user, channelsQuery.isSuccess, dmsQuery.isSuccess, usersQuery.isSuccess, channels, allChannels, users]);

  function markNavDuringRestore() {
    if (!restoredRef.current) navDuringRestoreRef.current = true;
  }

  function conversationRouteName(channel) {
    if (!channel) return null;
    if (channel.type !== "dm") return channel.name || null;
    return channel.dmUsername
      || users.find((candidate) => candidate.id === channel.dmUserId)?.username
      || channel.dmName
      || null;
  }

  function dmRouteName(conversation) {
    if (!conversation) return null;
    if (!conversation.isGroup) return conversation.withUser?.username || null;
    const people = (conversation.participants || []).filter((person) => person.id !== user.id);
    return conversation.name?.startsWith("dm-")
      ? people.map((person) => person.displayName).join(", ")
      : conversation.name;
  }

  function activeDmFromConversation(conversation) {
    const participants = conversation.participants || (conversation.withUser ? [conversation.withUser] : []);
    const people = participants.filter((person) => person.id !== user.id);
    const isGroup = conversation.isGroup || people.length > 1;
    return {
      id: conversation.id,
      type: "dm",
      name: conversation.name,
      dmName: isGroup ? (conversation.name?.startsWith("dm-") ? people.map((person) => person.displayName).join(", ") : conversation.name) : conversation.withUser?.displayName,
      dmUsername: isGroup ? undefined : conversation.withUser?.username,
      dmUserId: isGroup ? undefined : conversation.withUser?.id,
      participants,
      members: participants.map((person) => person.id),
      memberCount: conversation.memberCount ?? participants.length,
      createdBy: conversation.createdBy,
      isSelf: conversation.isSelf,
    };
  }

  function setView(nextView, channel = activeChannelRef.current, options = {}) {
    const { messageId, threadId, ...navigationOptions } = options;
    setViewState(nextView);
    navigate(
      workspacePath({
        view: nextView,
        convId: channel?.id || null,
        convName: conversationRouteName(channel),
        convType: channel?.type || null,
        messageId,
        threadId,
      }),
      navigationOptions
    );
  }

  // Jump targets belong to the conversation that created them. Clear them
  // before ordinary navigation so a failed/stale target cannot be retried in
  // the next channel.
  function clearNavigationTarget() {
    setJumpMessageId(null);
    setOpenThreadReq(null);
    setScrollToBottomTarget(null);
  }

  function handleActivityReady() {
    queryClient.invalidateQueries({ queryKey: queryKeys.activity });
  }

  function leaveGroupsView() {
    setGroupToOpen(null);
  }

  function handleOpenGroups(group = null) {
    markNavDuringRestore();
    clearNavigationTarget();
    searchRef.current?.clear();
    setSearchQuery(null);
    setGroupToOpen(group);
    setView("groups");
    setNavOpen(false);
  }

  function handleViewSelect(nextView) {
    leaveGroupsView();
    markNavDuringRestore();
    clearNavigationTarget();
    searchRef.current?.clear();
    setSearchQuery(null);
    if (nextView === "dms") {
      setActiveChannel(null);
      setView(nextView, null);
    } else if (nextView === "home") {
      // Keep the last channel selected on desktop while visiting full-page
      // views. On mobile, Home is the channel picker and must reveal the
      // navigation drawer instead of leaving the active conversation open.
      if (isMobileViewport()) {
        setActiveChannel(null);
        setView(nextView, null);
      } else {
        setView(nextView);
      }
    } else {
      setView(nextView);
    }
    setNavOpen(false);
  }

  function handleSidebarSelect(channel) {
    leaveGroupsView();
    markNavDuringRestore();
    clearNavigationTarget();
    setSearchQuery(null);
    setActiveChannel(channel);
    setView("home", channel);
    setNavOpen(false);
  }

  function handleSelectRecentChannel(recent) {
    const channel = channels.find((candidate) => candidate.id === recent.id)
      || allChannels.find((candidate) => candidate.id === recent.id);
    if (channel) {
      unhideChannel(channel.id);
      handleSidebarSelect(channel);
    }
  }

  function handleBrowseChannels() {
    leaveGroupsView();
    markNavDuringRestore();
    clearNavigationTarget();
    setSearchQuery(null);
    setView("browse");
    setNavOpen(false);
  }

  function handleStartConversation() {
    leaveGroupsView();
    markNavDuringRestore();
    clearNavigationTarget();
    setSearchQuery(null);
    setNavOpen(false);
    setShowNewMessage(true);
  }

  function handleQuickAction(actionId) {
    if (actionId === "add-people") return setShowAddPeople(true);
    if (actionId === "search-channel") return searchRef.current?.searchInChannel(activeChannel?.name);
    if (actionId === "view-channel-details") return channelViewRef.current?.openDetailsPanel();
    if (actionId === "view-members") return channelViewRef.current?.openMembersPanel();
    if (actionId === "view-files") return channelViewRef.current?.openFilesPanel();
    if (actionId === "view-pinned") return channelViewRef.current?.openPinnedPanel();
    if (actionId === "toggle-channel-starred") return activeChannel && handleToggleChannelStarred(activeChannel.id);
    if (actionId === "view-profile") return activeChannel?.dmUserId && openProfile(activeChannel.dmUserId);
    if (actionId === "toggle-dm-starred") {
      return isGroupDmChannel(activeChannel)
        ? activeChannel && handleToggleChannelStarred(activeChannel.id)
        : activeChannel?.dmUserId && handleToggleStarred(activeChannel.dmUserId);
    }
    switch (actionId) {
      case "new-message":
        return handleStartConversation();
      case "create-channel":
        return setShowCreate(true);
      case "browse-channels":
        return handleBrowseChannels();
      case "home":
      case "dms":
      case "activity":
      case "saved":
      case "groups":
        return handleViewSelect(actionId);
      case "settings":
        return openSettings();
      default:
        return undefined;
    }
  }

  function handleSidebarOpenDm(target, isSelf) {
    markNavDuringRestore();
    handleOpenDm(target, isSelf, view === "home" ? "home" : "dms");
    setNavOpen(false);
  }

  const visibleChannels = useMemo(
    () => [...new Map([...allChannels, ...channels].map((c) => [c.id, c])).values()],
    [channels, allChannels]
  );
  const myChannelIds = useMemo(() => channels.map((c) => c.id), [channels]);
  const searchChannel = activeChannel;
  const isSearchGroupDm = isGroupDmChannel(searchChannel);
  const searchIsMember = !!searchChannel && (searchChannel.members || []).includes(user?.id);
  const searchCanAddPeople = searchChannel
    && !searchChannel.isArchived
    && searchChannel.type !== "dm"
    && searchChannel.name?.toLowerCase() !== "general"
    && searchIsMember;
  const channelStarActions = searchIsMember ? [{
    id: "toggle-channel-starred",
    label: starredChannelIds.has(searchChannel.id) ? t("unstarChannel") : t("starChannel"),
    keywords: ["star", "starred", "favorite", "favourite"],
    group: t("currentChannel"),
  }] : [];
  const currentChannelActions = searchChannel?.type === "app"
    ? (view === "home" && workspace.appChannelsEnabled !== false && !searchChannel.isArchived ? channelStarActions : [])
    : view === "home"
    || (view === "dms" && searchChannel?.type === "dm")
    ? searchChannel?.type === "dm"
      ? [
        { id: "view-files", label: t("viewFiles"), keywords: ["files"], group: t("currentConversation") },
        ...(isSearchGroupDm
          ? [{ id: "view-members", label: t("viewMembers"), keywords: ["members", "people", "participants"], group: t("currentConversation") }]
          : [{ id: "view-profile", label: t("viewProfile"), keywords: ["profile", "person", "user"], group: t("currentConversation") }]),
        ...(isSearchGroupDm || searchChannel.dmUserId ? [{
          id: "toggle-dm-starred",
          label: (isSearchGroupDm ? starredChannelIds.has(searchChannel.id) : starredIds.has(searchChannel.dmUserId)) ? t("unstarConversation") : t("starConversation"),
          keywords: ["star", "starred", "favorite", "favourite"],
          group: t("currentConversation"),
        }] : []),
      ]
      : [
        ...(searchCanAddPeople ? [{ id: "add-people", label: t("addPeople"), keywords: ["add", "people", "members", "invite"], group: t("currentChannel") }] : []),
        { id: "search-channel", label: t("searchThisChannel"), keywords: ["search", "channel", "messages"], group: t("currentChannel") },
        { id: "view-channel-details", label: t("viewChannelDetails"), keywords: ["details", "topic", "description"], group: t("currentChannel") },
        { id: "view-members", label: t("viewMembers"), keywords: ["members", "people", "participants"], group: t("currentChannel") },
        { id: "view-files", label: t("viewFiles"), keywords: ["files"], group: t("currentChannel") },
        { id: "view-pinned", label: t("viewPinnedMessages"), keywords: ["pinned", "pins", "messages"], group: t("currentChannel") },
        ...channelStarActions,
      ]
    : [];
  const myPublicChannelIdSet = useMemo(
    () => new Set(channels.filter((channel) => channel.type === "public" || channel.type === "app").map((channel) => channel.id)),
    [channels]
  );
  const cacheCatalogChannels = useCallback((found) => {
    if (!found?.length) return;
    setAllChannels((previous) => {
      const merged = new Map(previous.map((channel) => [channel.id, channel]));
      for (const channel of found) {
        if (!channel.isArchived && (channel.type === "public" || (channel.type === "app" && channel.appVisibility === "public"))) merged.set(channel.id, { ...merged.get(channel.id), ...channel });
      }
      // This cache supports quick navigation and message channel tags; Browse
      // owns its paged results, so retaining its entire history is unnecessary.
      return [...merged.values()].slice(-500);
    });
  }, []);
  const updateCatalogCache = useCallback((updater) => {
    setAllChannels((previous) => {
      const next = typeof updater === "function" ? updater(previous) : updater;
      return (next || []).slice(-500);
    });
  }, []);
  const findPublicChannels = useCallback(async (q) => {
    const result = await api.browseChannels({ q, membership: "all", limit: 8 });
    cacheCatalogChannels(result.channels || []);
    return result.channels || [];
  }, [cacheCatalogChannels]);

  const findMentionChannels = useCallback(async (q) => {
    const { channels } = await api.findMentionChannels(q);
    return channels || [];
  }, []);

  const findSearchChannels = useCallback(async (q) => {
    const [active, archived] = await Promise.allSettled([
      findPublicChannels(q),
      api.browseChannels({ q, membership: "archived", limit: 8 }),
    ]);
    return [
      ...(active.status === "fulfilled" ? active.value : []),
      ...(archived.status === "fulfilled" ? archived.value.channels || [] : []),
    ];
  }, [findPublicChannels]);

  // Real-time layer: socket listeners + live Activity-badge counts.
  // (refreshChannels/refreshDms are hoisted declarations below.)
  const {
    activityBadge,
    onlineIds,
    connectionStatus,
    recoveryEpoch,
    syncActivity,
  } =
    useRealtime({
      user,
      activeChannel: !searchQuery && (view === "home" || view === "dms") ? activeChannel : null,
      channels,
      dms,
      starredIds,
      setChannels,
      setAllChannels: updateCatalogCache,
      setDms,
      setUsers,
      setCustomEmojis,
      setSavedIds,
      setStarredIds,
      setStarredChannelIds,
      setActiveChannel,
      setWorkspace,
      jumpToMessage: handleJump,
      setProfileUser,
      refreshChannels,
      refreshDms,
      onAuthInvalid: () => setSessionExpired(true),
    });

  const hasConnectionIssue =
    connectionStatus !== "online" &&
    connectionStatus !== "connecting" &&
    connectionStatus !== "auth-error";

  // Only surface an established connection dropping if it lasts long enough
  // to be actionable, avoiding transient banner flashes and layout shifts.
  useEffect(() => {
    if (!hasConnectionIssue) {
      setConnectionBannerVisible(false);
      return;
    }
    const timer = setTimeout(() => setConnectionBannerVisible(true), CONNECTION_BANNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [hasConnectionIssue]);

  const birthday = user?.birthday;
  const profileDatesComplete = !!(user?.birthday && user?.birthYear != null && user?.organizationStartDate);
  const celebrationUserId = user?.isAdmin || user?.mustResetPassword || sessionExpired || !profileDatesComplete ? null : user?.id;

  const organizationStartDate = user?.organizationStartDate;
  const organizationStartYear = Number(organizationStartDate?.slice(0, 4));
  const showBirthday = useCallback(() => {
    setCelebrations(queue => [...queue, { kind: "birthday", age: null }]);
  }, []);
  const showOrganizationAnniversary = useCallback((year: number) => {
    setCelebrations(queue => [...queue, { kind: "anniversary", age: year - organizationStartYear }]);
  }, [organizationStartYear]);
  useAnnualCelebration(celebrationUserId, birthday, api.claimBirthdayCelebration, showBirthday);
  useAnnualCelebration(
    workspaceQuery.isLoading ? null : celebrationUserId,
    organizationStartDate?.slice(5),
    api.claimOrganizationAnniversary,
    showOrganizationAnniversary,
    organizationStartYear + 1,
  );
  const celebration = celebrations[0];

  // Restore the session on load if a token is present.
  useEffect(() => {
    let cancelled = false;
    let retryTimer = null;
    let retryDelay = 1000;

    const restore = async () => {
      try {
        // Electron localStorage can be reset when its file origin changes
        // (for example after an installed-app update). Recover the session
        // from the native encrypted store before deciding that login is needed.
        await restoreNativeToken();
        if (!getToken()) {
          if (!cancelled) setLoading(false);
          return;
        }
        const { user } = await api.me();
        if (cancelled) return;
        setUser(user);
        setStartupUnavailable(false);
        setLoading(false);
      } catch (error) {
        if (cancelled) return;
        if (error?.status === 401) {
          // An expired token cannot be associated with an authenticated user
          // during startup, so return directly to the login screen.
          setToken(null);
          setSessionExpired(false);
          setStartupUnavailable(false);
          setLoading(false);
          return;
        }
        setStartupUnavailable(true);
        retryTimer = setTimeout(restore, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 10000);
      }
    };

    restore();
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
    };
  }, []);

  function refreshDms() {
    queryClient.invalidateQueries({ queryKey: workspaceKeys.dms });
  }
  function refreshChannels() {
    queryClient.invalidateQueries({ queryKey: workspaceKeys.channels });
  }

  function clearScrollToBottomTarget() {
    setScrollToBottomTarget(null);
  }

  // Mark a conversation read: clear its unread locally (no refetch) and persist
  // the read marker, throttled so a busy channel doesn't write on every message.
  async function handleRead(channelId) {
    setChannels((prev) => prev.map((c) => (c.id === channelId && c.unread ? { ...c, unread: 0, unreadMentions: 0 } : c)));
    setDms((prev) => prev.map((d) => (d.id === channelId && d.unread ? { ...d, unread: 0, unreadMentions: 0 } : d)));
    async function persistRead() {
      markReadTimerRef.current[channelId] = null;
      markReadAtRef.current[channelId] = Date.now();
      try {
        await api.markRead(channelId);
      } catch {
        // Reconcile an optimistic clear if the server did not record the read.
        refreshChannels();
        refreshDms();
      }
    }
    clearTimeout(markReadTimerRef.current[channelId]);
    const now = Date.now();
    const elapsed = now - (markReadAtRef.current[channelId] || 0);
    if (elapsed < 1500) {
      markReadTimerRef.current[channelId] = setTimeout(() => {
        // Don't clear newer messages that arrived after the tab was hidden.
        if (!document.hidden) void persistRead();
      }, 1500 - elapsed);
      return;
    }
    await persistRead();
  }

  // Restore the user's last view + conversation (or fall back to the first
  // channel) once channels & DMs are loaded.
  function applyLocation(saved, chs, conversations) {
    let nextView = "home";
    const rememberedChannel = activeChannelRef.current;
    let active = isMobileViewport()
      ? null
      : rememberedChannel
        || chs.find((channel) => channel.name.toLowerCase() === "general")
        || chs[0]
        || null;
    if (saved?.view === "browse") {
      nextView = "browse";
      active = chs.find((channel) => channel.id === saved.convId) || active;
    } else if (saved?.view === "calendar" || saved?.view === "groups" || saved?.view === "activity" || saved?.view === "saved" || saved?.view === "reminders" || saved?.view === "settings") {
      nextView = saved.view; // full-page views, no conversation needed
    } else if (!isMobileViewport() && saved?.convType === "dm" && saved.convId) {
      const dm = conversations.find((d) => d.id === saved.convId);
      if (dm) {
        nextView = "dms";
        active = activeDmFromConversation(dm);
      }
    } else if (!isMobileViewport() && saved?.convId) {
      const ch = chs.find((c) => c.id === saved.convId);
      if (ch) {
        nextView = saved.view === "dms" ? "dms" : "home";
        active = ch;
      }
    } else if (saved?.view === "dms") {
      nextView = "dms";
      active = null;
    }
    setViewState(nextView);
    setActiveChannel(active);
  }

  async function applyRouteLocation(route, chs, conversations) {
    setShowSettings(false);
    setShowApiDocs(route.overlay === "api-docs");
    setSearchQuery(route.searchQuery);
    const applyRouteMessageTarget = (channelId) => {
      if (route.messageId && route.threadId) {
        setJumpMessageId(null);
        setOpenThreadReq({ channelId, rootId: route.threadId, messageId: route.messageId });
      } else {
        setOpenThreadReq(null);
        setJumpMessageId(route.messageId || null);
      }
    };

    const currentChannel = activeChannelRef.current;
    const routeConversation = route.convId?.toLowerCase();
    if (route.convId && currentChannel?.id === route.convId) {
      setViewState(route.view);
      applyRouteMessageTarget(currentChannel.id);
      return;
    }

    if (route.convType === "dm" && route.convId) {
      let dm = conversations.find((conversation) =>
        conversation.id === route.convId
        || dmRouteName(conversation)?.toLowerCase() === routeConversation
      );
      if (!dm) {
        const person = users.find((candidate) => candidate.username.toLowerCase() === routeConversation);
        if (person) {
          const result = await api.openDm(person.id).catch(() => null);
          if (result?.channel) dm = { id: result.channel.id, withUser: person };
        }
      }
      if (!dm) {
        const result = await api.getChannel(route.convId).catch(() => null);
        if (result?.channel && result.channel.type !== "dm") {
          const convertedChannel = result.channel;
          setViewState("home");
          setActiveChannel(convertedChannel);
          applyRouteMessageTarget(convertedChannel.id);
          navigate(workspacePath({
            view: "home",
            convId: convertedChannel.id,
            convName: convertedChannel.name,
            convType: convertedChannel.type,
            messageId: route.messageId,
            threadId: route.threadId,
          }), { replace: true });
          return;
        }
        const other = result?.members?.find((member) => member.id !== user.id)
          || (result?.channel?.members?.length === 1 ? user : null);
        if (result?.channel?.type === "dm" && other) dm = { id: result.channel.id, withUser: other };
      }
      if (dm) {
        setViewState(route.view === "home" ? "home" : "dms");
        const activeDm = activeDmFromConversation(dm);
        setActiveChannel(activeDm);
        applyRouteMessageTarget(dm.id);
        if (route.convId !== dm.id) {
          navigate(workspacePath({
            view: route.view === "home" ? "home" : "dms",
            convId: dm.id,
            convName: dm.name,
            convType: "dm",
            messageId: route.messageId,
            threadId: route.threadId,
          }), { replace: true });
        }
        return;
      }
    }

    if (route.convType === "channel" && route.convId) {
      let channel = chs.find((candidate) => candidate.id === route.convId || candidate.name.toLowerCase() === routeConversation)
        || allChannels.find((candidate) => candidate.id === route.convId || candidate.name.toLowerCase() === routeConversation);
      if (!channel) {
        channel = await api.getChannelByName(route.convId).then(({ channel }) => channel).catch(() => null)
          || await api.getChannel(route.convId).then(({ channel }) => channel).catch(() => null);
        if (channel?.type === "public" || channel?.type === "app") cacheCatalogChannels([channel]);
      }
      if (channel && channel.type !== "dm") {
        setViewState("home");
        setActiveChannel(channel);
        applyRouteMessageTarget(channel.id);
        return;
      }
    }

    applyLocation(route, chs, conversations);
  }

  // Restore navigation once the independently fetched channel and DM queries
  // have both resolved. The other workspace queries continue in parallel.
  useEffect(() => {
    if (!user || !channelsQuery.isSuccess || !dmsQuery.isSuccess || !usersQuery.isSuccess) return;
    if (restoredUserRef.current === user.id) return;
    restoredUserRef.current = user.id;
    setLocationRestored(false);
    restoredRef.current = false; // restore again for this (possibly new) account
    navDuringRestoreRef.current = false;
    let cancelled = false;
    Promise.resolve()
      .then(async () => {
        const chs = channels;
        const conversations = dms;
        const inviteId = new URLSearchParams(window.location.search).get("invite");
        let invitedChannel = inviteId && chs.find((channel) => channel.id === inviteId);
        if (inviteId && !invitedChannel) {
          invitedChannel = await api.getChannel(inviteId).then(({ channel }) => channel).catch(() => null);
          if (cancelled) return;
          if (invitedChannel?.type === "public" || invitedChannel?.type === "app") cacheCatalogChannels([invitedChannel]);
        }
        const route = currentRoute(location);
        const hasExplicitRoute = location.pathname !== "/" || !!route.searchQuery || !!route.overlay;
        if (invitedChannel) {
          setActiveChannel(invitedChannel);
          setViewState("home");
          navigate(workspacePath({ view: "home", convId: invitedChannel.id, convName: invitedChannel.name, convType: invitedChannel.type }), { replace: true });
        } else if (hasExplicitRoute) {
          await applyRouteLocation(route, chs, conversations);
        } else if (!navDuringRestoreRef.current) {
          const storedLocation = readJson(`echo.loc.${user.id}`, null);
          const saved = storedLocation && typeof storedLocation === "object" && !Array.isArray(storedLocation) ? storedLocation : null;
          applyLocation(saved, chs, conversations);
          const savedConversation = saved?.convType === "dm"
            ? conversations.find((conversation) => conversation.id === saved.convId)
            : chs.find((channel) => channel.id === saved?.convId);
          navigate(workspacePath({
            view: ["home", "dms", "browse", "groups", "calendar", "activity", "saved", "reminders", "settings"].includes(saved?.view) ? saved.view : "home",
            convId: typeof saved?.convId === "string" ? saved.convId : null,
            convType: saved?.convType === "dm" ? "dm" : savedConversation?.type || null,
            convName: saved?.convType === "dm"
              ? savedConversation?.withUser?.username || saved?.convName || ""
              : savedConversation?.name || "",
          }), { replace: true });
        } else {
          writeCurrentLocation(user.id);
        }
        restoredRef.current = true;
        setLocationRestored(true);
      })
      .catch(() => {
        restoredRef.current = true;
        setLocationRestored(true);
      });
    return () => {
      cancelled = true;
    };
  }, [user, channelsQuery.isSuccess, dmsQuery.isSuccess, usersQuery.isSuccess, cacheCatalogChannels, location.key]);

  useEffect(() => {
    if (user) syncActivity(activityItems);
  }, [user, activityItems]);

  // Persist the current location as a backward-compatible fallback for users
  // upgrading from versions that did not expose routes in the URL.
  useEffect(() => {
    if (!user || !restoredRef.current) return;
    writeCurrentLocation(user.id);
  }, [user, view, activeChannel]);

  function writeCurrentLocation(userId) {
    const loc = {
      view: viewRef.current,
      convId: activeChannelRef.current?.id || null,
      convType: activeChannelRef.current?.type || null,
    };
    writeJson(`echo.loc.${userId}`, loc);
  }

  // React Router owns browser history. Apply URL changes (including Back and
  // Forward) to the existing workspace state once startup restoration is done.
  useEffect(() => {
    if (!restoredRef.current) return;
    let cancelled = false;
    setProfileUser(null);
    applyRouteLocation(currentRoute(location), channels, dms).catch(() => {
      if (!cancelled) setToast(t("locationUnavailable"));
    });
    return () => void (cancelled = true);
  }, [location.key]);

  function handleEmojiCreated(emoji) {
    setCustomEmojis((prev) => (prev.some((e) => e.id === emoji.id) ? prev : [...prev, emoji]));
  }

  function handleAuthed({ token, user }) {
    sessionStorage.removeItem("echo.ssoBypass");
    queryClient.clear();
    setToken(token);
    setUser(user);
  }

  function handleLogout() {
    setSessionExpired(false);
    sessionStorage.setItem("echo.ssoBypass", "true");
    setToken(null);
    disconnectSocket();
    clearDraftAttachments();
    queryClient.clear();
    restoredUserRef.current = null;
    setUser(null);
    setCelebrations([]);
    setAllChannels([]);
    setCatalogCounts(null);
    setRecents([]);
    setActiveChannel(null);
    setScrollToBottomTarget(null);
    navigate("/", { replace: true });
  }

  const showSessionExpiredDialog = sessionExpired && !!user;

  function rememberRecent(item) {
    setRecents((prev) => {
      const next = addRecentConversation(prev, item);
      if (user?.id) writeJson(recentStorageKey(user.id), next);
      return next;
    });
  }

  // "Recent" means recently opened conversations, independent of whether the
  // user arrived through the sidebar, search, a link, Activity, or restoration.
  useEffect(() => {
    const conversationVisible = !searchQuery && activeChannel
      && (view === "home" || (view === "dms" && activeChannel.type === "dm"));
    if (!user?.id || !conversationVisible) return;
    const recent = recentForConversation(activeChannel, user.id);
    if (recent) rememberRecent(recent);
  }, [
    user?.id,
    view,
    searchQuery,
    activeChannel?.id,
    activeChannel?.type,
    activeChannel?.name,
    activeChannel?.dmName,
    activeChannel?.dmUsername,
    activeChannel?.dmUserId,
    activeChannel?.isSelf,
    activeChannel?.participants,
  ]);

  async function handleCreateChannel(name, type, readOnly = false, appUrl = "", isApp = false) {
    const { channel } = await api.createChannel(name, type, readOnly, appUrl, isApp);
    upsertChannel(channel);
    setActiveChannel(channel);
    setView("home", channel);
  }

  function upsertChannel(channel) {
    queryClient.invalidateQueries({ queryKey: ["channels", "catalog"] });
    const active = activeChannelRef.current;
    const existingDm = channel.type === "dm" ? dms.find((conversation) => conversation.id === channel.id) : null;
    const memberIds = channel.type === "dm" && channel.members?.length
      ? channel.members
      : existingDm?.participants?.map((participant) => participant.id) || [];
    const participantById = new Map([
      ...(existingDm?.participants || []).map((participant) => [participant.id, participant]),
      ...users.map((candidate) => [candidate.id, candidate]),
    ]);
    const participants = channel.type === "dm"
      ? memberIds.map((id) => participantById.get(id)).filter(Boolean)
      : null;
    const updatedChannel = channel.type === "dm" && participants.length > 2
      ? {
          ...channel,
          participants,
          dmName: channel.name?.startsWith("dm-")
            ? participants.filter((participant) => participant.id !== user.id).map((participant) => participant.displayName).join(", ")
            : channel.name,
        }
      : channel;
    if (active?.id === updatedChannel.id && (active.name !== updatedChannel.name || active.type !== updatedChannel.type)) {
      const nextView = updatedChannel.type === "private" ? "home" : viewRef.current;
      setViewState(nextView);
      navigate(workspacePath({
        view: nextView,
        convId: updatedChannel.id,
        convName: updatedChannel.name,
        convType: updatedChannel.type,
      }), { replace: true });
    }
    setChannels((prev) => {
      if (updatedChannel.type === "dm" || updatedChannel.isArchived) return prev.filter((c) => c.id !== updatedChannel.id);
      const exists = prev.some((c) => c.id === updatedChannel.id);
      const next = exists
        ? prev.map((c) => (c.id === updatedChannel.id ? updatedChannel : c))
        : [...prev, updatedChannel];
      return next.sort((a, b) => a.name.localeCompare(b.name));
    });
    setAllChannels((prev) => {
      if (!(updatedChannel.type === "public" || (updatedChannel.type === "app" && updatedChannel.appVisibility === "public")) || updatedChannel.isArchived) {
        return prev.filter((c) => c.id !== updatedChannel.id);
      }
      const exists = prev.some((c) => c.id === updatedChannel.id);
      const next = exists
        ? prev.map((c) => (c.id === updatedChannel.id ? updatedChannel : c))
        : [...prev, updatedChannel];
      return next.sort((a, b) => a.name.localeCompare(b.name));
    });
    setActiveChannel((prev) => (prev && prev.id === updatedChannel.id ? { ...prev, ...updatedChannel } : prev));
    setDms((prev) => updatedChannel.type === "dm"
      ? prev.map((conversation) => conversation.id === updatedChannel.id ? { ...conversation, ...updatedChannel } : conversation)
      : prev.filter((conversation) => conversation.id !== updatedChannel.id));
  }

  async function handleAddMember(userId) {
    const { channel } = await api.addChannelMember(activeChannel.id, userId);
    upsertChannel(channel);
  }

  async function handleRemoveMember(userId) {
    if (!activeChannel) return;
    const { channel } = await api.removeChannelMember(activeChannel.id, userId);
    upsertChannel(channel);
  }

  async function handlePromoteManager(userId) {
    if (!activeChannel) return;
    const { channel } = await api.promoteChannelManager(activeChannel.id, userId);
    upsertChannel(channel);
  }

  async function handleChangeVisibility(channel, type) {
    const { channel: updated } = await api.setChannelVisibility(channel.id, type);
    upsertChannel(updated);
  }

  function channelFallbackAfterRemoval(nextChannels) {
    if (isMobileViewport()) return null;
    return nextChannels.find((candidate) => candidate.name?.toLowerCase() === "general")
      || nextChannels[0]
      || null;
  }

  async function handleLeaveChannel(channel, managerId) {
    // #general is the default channel — leaving it isn't allowed.
    if ((channel.name || "").toLowerCase() === "general") return;
    const { channel: updated } = await api.leaveChannel(channel.id, managerId);
    setStarredChannelIds((prev) => {
      if (!prev.has(channel.id)) return prev;
      const next = new Set(prev);
      next.delete(channel.id);
      return next;
    });
    setHidden((prev) => persistHidden(new Set(prev).add(channel.id)));
    if (channel.type === "private") {
      api.getSaved().then(({ items }) => setSavedIds(new Set(items.map((item) => item.id)))).catch(() => {});
    }
    const { channels } = await api.listChannels();
    setChannels(channels);
    if (activeChannel?.id === channel.id) {
      if (channel.type === "app" && channel.appVisibility === "private" && channel.createdBy !== user.id) {
        const fallback = channelFallbackAfterRemoval(channels);
        setActiveChannel(fallback);
        setView("home", fallback);
      } else setActiveChannel(updated);
    }
  }

  async function handleDeleteChannel(channel) {
    await api.deleteChannel(channel.id);
    if (channel.type === "private") {
      api.getSaved().then(({ items }) => setSavedIds(new Set(items.map((item) => item.id)))).catch(() => {});
    }
    const { channels } = await api.listChannels();
    setChannels(channels);
    setAllChannels((prev) => prev.filter((candidate) => candidate.id !== channel.id));
    if (activeChannel?.id === channel.id) {
      const fallback = channelFallbackAfterRemoval(channels);
      setActiveChannel(fallback);
      setView("home", fallback);
    }
  }

  // Open (or create) a direct message with another user.
  // Open a user's profile card, resolving by id (avatar/name click) or by
  // username (an @mention click).
  async function openProfile(idOrHandle) {
    const key = String(idOrHandle).toLowerCase();
    const u = users.find(
      (x) =>
        x.id === idOrHandle ||
        x.username.toLowerCase() === key ||
        (x.aliases || []).some((alias) => String(alias).toLowerCase() === key)
    );
    if (u) setProfileUser(u);
    else if (idOrHandle) {
      try {
        const result = await api.getUser(idOrHandle);
        if (result.user) setProfileUser(result.user);
      } catch {
        // The author may have been removed; keep the profile action a no-op.
      }
    }
  }

  function activeWorkspacePath() {
    return workspacePath({
      view,
      convId: activeChannel?.id || null,
      convName: conversationRouteName(activeChannel),
      convType: activeChannel?.type || null,
      searchQuery,
    });
  }

  // Route-backed overlays retain the workspace path underneath, so Back closes
  // them and a refresh still has a deterministic fallback.
  function openSettings() {
    navigate("/settings/account", { state: { workspacePath: activeWorkspacePath() } });
  }
  function closeSettings() {
    if (location.pathname.startsWith("/settings") && location.state?.workspacePath) navigate(-1);
    else if (location.pathname.startsWith("/settings")) navigate(workspacePath({
      view: activeChannel?.type === "dm" ? "dms" : "home",
      convId: activeChannel?.id || null,
      convName: conversationRouteName(activeChannel),
      convType: activeChannel?.type || null,
    }), { replace: true });
    else setShowSettings(false);
  }
  function changeSettingsTab(tab) {
    navigate(`/settings/${tab}`, { replace: true, state: { workspacePath: location.state?.workspacePath || activeWorkspacePath() } });
  }
  function openApiDocs() {
    navigate("/api-docs", { state: { workspacePath: activeWorkspacePath() } });
  }
  function closeApiDocs() {
    if (location.pathname === "/api-docs" && location.state?.workspacePath) navigate(-1);
    else if (location.pathname === "/api-docs") navigate(activeWorkspacePath(), { replace: true });
    else setShowApiDocs(false);
  }

  async function handleOpenDm(target, isSelf = false, destination = "dms", existingChannel = null) {
    leaveGroupsView();
    markNavDuringRestore();
    clearNavigationTarget();
    setSearchQuery(null);
    const channel = existingChannel || (await api.openDm(
      target.participants?.length > 1 ? target.participants.map((participant) => participant.id) : target.id
    )).channel;
    const existing = dms.find((d) => d.id === channel.id);
    const participants = target.participants || existingChannel?.participants || (target.id ? [target] : []);
    const activeDm = {
      ...channel,
      type: "dm",
      dmName: isSelf ? `${target.displayName} (${t("you")})` : (participants.length > 1 ? participants.filter((person) => person.id !== user.id).map((person) => person.displayName).join(", ") : target.displayName),
      dmUsername: participants.length > 1 ? undefined : target.username,
      dmUserId: participants.length > 1 ? undefined : target.id,
      participants,
      isSelf,
    };
    setActiveChannel(activeDm);
    setView(destination, activeDm);
    if (!scrollStates[channel.id] && (!existing || (existing.unread || 0) === 0)) {
      setScrollToBottomTarget((prev) => ({ id: (prev?.id || 0) + 1, channelId: channel.id }));
    }
    refreshDms();
  }

  async function handlePrepareDm(targets) {
    const selected = Array.isArray(targets) ? targets : [targets];
    const { channel } = await api.openDm(selected.map((target) => target.id));
    return {
      ...channel,
      type: "dm",
      dmName: selected.map((target) => target.displayName).join(", "),
      dmUsername: selected.length === 1 ? selected[0].username : undefined,
      dmUserId: selected.length === 1 ? selected[0].id : undefined,
      participants: selected,
      isGroup: selected.length > 1,
    };
  }

  async function handleStartDm(targets, channel) {
    const selected = Array.isArray(targets) ? targets : [targets];
    const target = selected.length === 1
      ? selected[0]
      : { participants: selected, displayName: selected.map((item) => item.displayName).join(", ") };
    await handleOpenDm(target, false, "dms", channel);
  }

  async function handleHideDm(conv) {
    if (starredIds.has(conv.withUser.id) || starredChannelIds.has(conv.id)) return;
    await api.hideDm(conv.id);
    setDms((prev) => prev.filter((d) => d.id !== conv.id));
    if (activeChannel?.id === conv.id) {
      setActiveChannel(null);
      setView("dms", null);
    }
  }

  function persistHidden(set) {
    writeJson(HIDDEN_KEY, [...set]);
    return set;
  }
  function handleHideChannel(id) {
    setHidden((prev) => persistHidden(new Set(prev).add(id)));
    if (activeChannel?.id === id) {
      setActiveChannel(null);
      setView("home", null);
    }
  }
  function unhideChannel(id) {
    setHidden((prev) => {
      const n = new Set(prev);
      n.delete(id);
      return persistHidden(n);
    });
  }

  async function handlePickChannel(picked) {
    if (picked?.type === "app" && !window.echoDesktopApps) return;
    // Recent entries only store the ID and name. Resolve the current channel
    // when it is no longer in the active lists, including after archiving.
    if (picked.type === "channel") {
      picked = channels.find((c) => c.id === picked.id)
        || allChannels.find((c) => c.id === picked.id)
        || await api.getChannel(picked.id).then(({ channel }) => channel).catch(() => null);
      if (!picked) {
        setToast(t("channelUnavailable"));
        return;
      }
    }
    leaveGroupsView();
    markNavDuringRestore();
    clearNavigationTarget();
    setSearchQuery(null);
    unhideChannel(picked.id); // re-show if it was hidden
    // Open it (preview if you're not a member — a Join button will appear).
    const full = picked.isArchived ? picked : channels.find((c) => c.id === picked.id) || allChannels.find((c) => c.id === picked.id) || picked;
    setActiveChannel(full);
    setView("home", full);
  }

  function handleAppChannelMention(event) {
    const tag = event.target.closest?.(".channel-tag[data-app-channel]");
    if (!tag) return;
    event.preventDefault();
    event.stopPropagation();
    if (!window.echoDesktopApps) {
      setShowDesktopChannelNotice(true);
      return;
    }
    void handleOpenChannelTag(tag.dataset.channelId || tag.dataset.channelTag);
  }

  async function handleOpenChannelTag(name) {
    let picked = visibleChannels.find((channel) => (channel.type === "public" || (channel.type === "app" && channel.appVisibility === "public")) && (channel.id === name || channel.name === name));
    if (!picked) {
      picked = await (name.match?.(/^[a-f0-9]{24}$/i) ? api.getChannel(name) : api.getChannelByName(name)).then(({ channel }) => channel).catch(() => null);
      if (picked?.type === "public" || picked?.type === "app") cacheCatalogChannels([picked]);
    }
    if (picked) handlePickChannel(picked);
    else setToast(t("channelUnavailable"));
  }

  async function handleJoinChannel(channel) {
    const { channel: joinedPayload } = await api.joinChannel(channel.id);
    const joined = joinedPayload || { ...channel, joined: true };
    setChannels((previous) => {
      const next = previous.some((item) => item.id === joined.id)
        ? previous.map((item) => item.id === joined.id ? joined : item)
        : [...previous, joined];
      return next;
    });
    setActiveChannel(joined);
    cacheCatalogChannels([{ ...joined, joined: true }]);
    // Refresh the complete sidebar in the background without delaying the
    // catalog row update or the transition into the joined channel.
    api.listChannels().then(({ channels: fresh }) => setChannels(fresh)).catch(() => {});
    return joined;
  }

  function handlePickUser(picked) {
    markNavDuringRestore();
    handleOpenDm(picked);
  }

  function handlePickDm(picked) {
    const conversation = dms.find((candidate) => candidate.id === picked.id);
    if (!conversation) {
      setToast(t("conversationUnavailable"));
      return;
    }
    markNavDuringRestore();
    clearNavigationTarget();
    setSearchQuery(null);
    const activeDm = activeDmFromConversation(conversation);
    setActiveChannel(activeDm);
    setView("dms", activeDm);
  }

  // Jump from the Activity feed to the conversation. The item may be a channel
  // you're in, a DM, or a public channel you haven't joined — handle all three
  // (previously only member channels opened, so DM activity did nothing). If the
  // item is a thread reply, also open its thread so it gets marked read (a
  // thread mention stays unread until the thread itself is opened).
  async function handleJump(item) {
    markNavDuringRestore();
    const channelId = typeof item === "string" ? item : item.channelId;
    // Channel add/remove activity entries are navigation events, not
    // messages. Their `id` is a synthetic activity-event id and must not be
    // sent to the message-centering endpoint.
    const messageId =
      typeof item === "string"
        ? null
        : item.kind === "channel_add" || item.kind === "channel_remove"
        ? null
        : item.messageId || item.id;
    const threadId = typeof item === "string" ? null : item.threadId;
    const channelType = typeof item === "string" ? null : item.channelType;
    clearNavigationTarget();
    setSearchQuery(null);
    if (messageId || threadId) clearScrollState(channelId);

    let opened = false;
    const channel = channels.find((c) => c.id === channelId) || (channelType !== "dm" ? await api.getChannel(channelId).then(({ channel }) => channel.type !== "dm" ? channel : null).catch(() => null) : null);
    if (channel) {
      setActiveChannel(channel);
      setView("home", channel, { messageId, threadId });
      opened = true;
    } else {
      let dm = dms.find((d) => d.id === channelId);
      // Hidden DMs are omitted from /dms, but the current user remains a
      // member and can still access the conversation and its messages.
      if (!dm && channelType === "dm") {
        try {
          const result = await api.getChannel(channelId);
          const other = (result.members || []).find((member) => member.id !== user.id)
            || (result.channel?.members?.length === 1 ? user : null);
          if (result.channel?.type === "dm" && other) {
            dm = { id: result.channel.id, withUser: other };
          }
        } catch {
          /* fall through to the access error below */
        }
      }
      if (dm) {
        const activeDm = activeDmFromConversation(dm);
        setActiveChannel(activeDm);
        setView("dms", activeDm, { messageId, threadId });
        opened = true;
      }
    }
    if (!opened) setToast(t("conversationAccessDenied"));

    if (opened && threadId) setOpenThreadReq({ channelId, rootId: threadId, messageId });
    if (opened && messageId && !threadId) setJumpMessageId(messageId);
  }

  // Run a full-text message search (from the search bar, on Enter).
  function handleSearchMessages(q) {
    markNavDuringRestore();
    setViewState("home");
    setSearchQuery(q);
    navigate(workspacePath({ searchQuery: q }));
  }

  // Preserve the matching reply and its root so thread search results open
  // the thread at the exact reply, including when the destination is reloaded.
  function handleSearchJump(result) {
    markNavDuringRestore();
    searchRef.current?.clear();
    handleJumpToMessage({
      channelId: result.channelId,
      messageId: result.id,
      threadId: result.parentId || undefined,
      channelType: result.channelType,
      channelName: result.channelName,
    });
  }

  // Whether the user can open a forwarded message's source channel.
  const canJumpToForward = useCallback(
    (ref) => {
      if (!ref?.channelId || !ref?.messageId) return false;
      // If the original lives in the currently open channel, we can always jump
      // back to it, including thread replies inside private channels.
      if (activeChannel?.id === ref.channelId) return true;
      // Otherwise, only originals in public channels are linkable. A message
      // forwarded out of a DM or a private channel is shared as a snapshot only.
      if (ref.channelType !== "public") return false;
      return true;
    },
    [activeChannel]
  );

  // Open the original of a forwarded message. If the user can't access its
  // channel, let them know instead of silently failing.
  const handleJumpToMessage = useCallback(
    async (ref, options = {}) => {
      if (!ref?.channelId || !ref?.messageId) return;
      const { channelId, messageId, channelType, threadId } = ref;
      setSearchQuery(null);
      if (options.focus !== "bottom") clearScrollState(channelId);

      if (options.focus === "bottom") {
        const channel = channels.find((c) => c.id === channelId) || (channelType !== "dm" ? await api.getChannel(channelId).then(({ channel }) => channel).catch(() => null) : null);
        const dm = dms.find((d) => d.id === channelId);
        if (channel) {
          setActiveChannel(channel);
          setView("home", channel, { messageId, threadId });
          setScrollToBottomTarget((prev) => ({ id: (prev?.id || 0) + 1, channelId }));
          if (threadId) setOpenThreadReq({ channelId, rootId: threadId, messageId });
          return;
        }
        if (dm) {
          const activeDm = activeDmFromConversation(dm);
          setActiveChannel(activeDm);
          setView("dms", activeDm, { messageId, threadId });
          setScrollToBottomTarget((prev) => ({ id: (prev?.id || 0) + 1, channelId }));
          if (threadId) setOpenThreadReq({ channelId, rootId: threadId, messageId });
          return;
        }
        setToast(t("conversationAccessDenied"));
        return;
      }

      if (channelType === "dm") {
        const conv = dms.find((d) => d.id === channelId);
        if (!conv) return setToast(t("forwardedDirectMessageUnavailable"));
        const activeDm = activeDmFromConversation(conv);
        setActiveChannel(activeDm);
        setView("dms", activeDm, { messageId, threadId });
        if (threadId) setOpenThreadReq({ channelId, rootId: threadId, messageId });
        else setJumpMessageId(messageId);
        return;
      }

      // Public channels are browsable; private channels only if you're a member.
      const channel = channels.find((c) => c.id === channelId) || await api.getChannel(channelId).then(({ channel }) => channel).catch(() => null);
      if (!channel) {
        return setToast(t("forwardedChannelAccessDenied"));
      }
      setActiveChannel(channel);
      setView("home", channel, { messageId, threadId });
      if (threadId) setOpenThreadReq({ channelId, rootId: threadId, messageId });
      else setJumpMessageId(messageId);
    },
    [activeChannel, channels, dms, allChannels]
  );

  // Toggle a message's saved ("save for later") state, optimistically.
  function handleToggleSave(messageId) {
    const wasSaved = savedIds.has(messageId);
    setSavedIds((prev) => {
      const next = new Set(prev);
      if (next.has(messageId)) next.delete(messageId);
      else next.add(messageId);
      return next;
    });
    if (wasSaved) {
      queryClient.setQueryData(queryKeys.saved, (items = []) =>
        items.filter((item) => item.id !== messageId)
      );
    }
    api.toggleSaved(messageId)
      .catch(() => {
        // Roll back on failure.
        setSavedIds((prev) => {
          const next = new Set(prev);
          if (next.has(messageId)) next.delete(messageId);
          else next.add(messageId);
          return next;
        });
      })
      .finally(() => queryClient.invalidateQueries({ queryKey: queryKeys.saved }));
  }

  // Toggle a user's Starred status, optimistically.
  function handleToggleStarred(userId) {
    const wasStarred = starredIds.has(userId);
    setStarredIds((prev) => {
      const next = new Set(prev);
      wasStarred ? next.delete(userId) : next.add(userId);
      return next;
    });
    api.toggleStarred(userId).then(({ starred }) => {
      setStarredIds((prev) => {
        const next = new Set(prev);
        if (starred) next.add(userId);
        else next.delete(userId);
        return next;
      });
      refreshDms();
    }).catch(() => {
      setStarredIds((prev) => {
        const next = new Set(prev);
        if (wasStarred) next.add(userId);
        else next.delete(userId);
        return next;
      });
    });
  }

  function handleToggleChannelStarred(channelId) {
    const wasStarred = starredChannelIds.has(channelId);
    setStarredChannelIds((prev) => {
      const next = new Set(prev);
      wasStarred ? next.delete(channelId) : next.add(channelId);
      return next;
    });
    api.toggleChannelStarred(channelId).then(({ starred }) => {
      setStarredChannelIds((prev) => {
        const next = new Set(prev);
        if (starred) next.add(channelId);
        else next.delete(channelId);
        return next;
      });
    }).catch(() => {
      setStarredChannelIds((prev) => {
        const next = new Set(prev);
        if (wasStarred) next.add(channelId);
        else next.delete(channelId);
        return next;
      });
    });
  }

  // Auto-dismiss the toast.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2000);
    return () => clearTimeout(t);
  }, [toast]);

  // First-run walkthrough: shown once per account (tracked server-side so it
  // follows the user across browsers), after the workspace has had a moment to
  // render so the tour can spotlight real elements.
  useEffect(() => {
    if (loading || !user || user.onboarded || celebration) return;
    const t = setTimeout(openWalkthrough, 700);
    return () => clearTimeout(t);
  }, [loading, user, celebration]);

  function openWalkthrough() {
    const general = channels.find((channel) => channel.name.toLowerCase() === "general");
    if (!general || activeChannel?.id === general.id) {
      setShowTour(true);
      return;
    }
    handleSidebarSelect(general);
    window.setTimeout(() => setShowTour(true), 0);
  }

  function finishTour() {
    setShowTour(false);
    setUser((prev) => (prev ? { ...prev, onboarded: true } : prev));
    api.markOnboarded().catch(() => {});

    // The tour's final/skip button is a user gesture, so request permission
    // here while browsers still allow the prompt. A grant also opts the user
    // into notifications by default; blocked or unsupported browsers stay
    // unchanged and can be revisited from Settings.
    if (!notifySupported()) return;
    if (notifyPermission() === "granted") {
      setNotifyPref(true);
    } else if (notifyPermission() === "default") {
      requestNotifyPermission()
        .then((permission) => permission === "granted" && setNotifyPref(true))
        .catch(() => {});
    }
  }

  // Emoji set used everywhere: built-in Git workflow emoji, avatar emoji for
  // users with profile pictures, and workspace uploads. Uploads come last so
  // an intentional workspace customization wins on any name clash.
  const emojis = useMemo(() => {
    const userEmojis = users
      .filter((u) => u.avatarUrl)
      .map((u) => ({ id: `user:${u.id}`, name: u.username, url: u.avatarUrl, isUser: true }));
    return [...BUILT_IN_GIT_EMOJIS, ...userEmojis, ...customEmojis];
  }, [users, customEmojis]);
  const activeUnreadCount = activeChannel
    ? (activeChannel.type === "dm"
        ? dms.find((d) => d.id === activeChannel.id)?.unread || 0
        : channels.find((c) => c.id === activeChannel.id)?.unread || 0)
    : 0;
  const activeInitialScrollState =
    activeChannel && activeUnreadCount === 0 ? scrollStates[activeChannel.id] || null : null;

  if (loading) {
    const loadingLabel = startupUnavailable ? t("echoRestarting") : t("loading");
    return (
      <>
        <div className="centered startup-loading" role="status" aria-label={loadingLabel}>
          <AnimatedLoadingLabel label={loadingLabel} />
        </div>
        {showSessionExpiredDialog ? <SessionExpiredDialog onSignOut={handleLogout} /> : null}
      </>
    );
  }
  if (!user) {
    return (
      <>
        <Login onAuthed={handleAuthed} initialError={rhssoError} />
        {showSessionExpiredDialog ? <SessionExpiredDialog onSignOut={handleLogout} /> : null}
      </>
    );
  }
  // Account is on an admin-issued one-time password — force a new one first.
  if (user.mustResetPassword) {
    return (
      <>
        <ForcePasswordReset
          user={user}
          onDone={handleAuthed}
          onCancel={handleLogout}
        />
        {showSessionExpiredDialog ? <SessionExpiredDialog onSignOut={handleLogout} /> : null}
      </>
    );
  }

  return (
    <HonorsRecipientsContext.Provider value={honorsRecipientIds}>
    <RemindersProvider key={`reminders:${user.id}`} user={user} onJump={handleJump}>
    <div className="app-shell" onClickCapture={handleAppChannelMention} onKeyDownCapture={event => {
      if (event.key === "Enter" || event.key === " ") handleAppChannelMention(event);
    }}>
      <CalendarReminderNotifications key={`calendar-reminders:${user.id}`} userId={user.id} />
      <HonorsNotifications key={user.id} userId={user.id} />
      {!user.isAdmin && !profileDatesComplete && (
        <ProfileCompletionModal user={user} workspaceName={workspace?.name} onCompleted={(updated) => setUser((previous) => ({ ...previous, ...updated }))} />
      )}
      {celebration && !showSessionExpiredDialog && (
        <Suspense fallback={null}>
          <BirthdayCelebration
            key={celebration.kind}
            kind={celebration.kind}
            name={user.displayName}
            workspaceName={workspace?.name || "Echo"}
            workspaceLogoUrl={workspace?.logoUrl || null}
            age={celebration.age}
            onClose={() => setCelebrations(queue => queue.slice(1))}
          />
        </Suspense>
      )}
      {connectionBannerVisible && hasConnectionIssue && (
        <div
          className={`connection-banner ${connectionStatus === "recovering" ? "is-recovering" : "is-reconnecting"}`}
          data-testid="connection-banner"
          role="status"
          aria-live="polite"
        >
          <span className="connection-banner-dot" aria-hidden="true" />
          <span className="connection-banner-title">
            {connectionStatus === "recovering" ? t("connectionRestored") : t("reconnectingToEcho")}
          </span>
          <span className="connection-banner-detail">
            {connectionStatus === "recovering"
              ? t("syncingRecentMessages")
              : t("messagesSyncAutomatically")}
          </span>
        </div>
      )}
      <div
        className={`app ${navOpen ? "nav-open" : ""}`}
        data-testid="app-root"
        data-nav-open={navOpen ? "true" : "false"}
        data-mobile-nav={isMobileViewport() && !activeChannel && !searchQuery && view !== "browse" && view !== "groups" && view !== "calendar" ? "true" : "false"}
      >
        <div className="workspace-frame">
          <AppErrorBoundary fallback="The navigation panel could not be loaded." resetKey={user?.id}>
          <WorkspaceNavigation
          view={view}
          user={user}
          workspace={workspace}
          workspaceLoading={workspaceQuery.isLoading}
          channels={channels}
          dms={dms}
          customEmojis={emojis}
          activityItems={activityItems}
          hidden={hidden}
          starredIds={starredIds}
          starredChannelIds={starredChannelIds}
          onlineIds={onlineIds}
          activeChannel={activeChannel}
          activityBadge={activityBadge}
          forceSidebar={!!searchQuery}
          publicChannelCount={catalogCounts?.all}
          mode={mode}
          onSelectView={handleViewSelect}
          recents={recents}
          onSelectChannel={handleSidebarSelect}
          onSelectRecentChannel={handleSelectRecentChannel}
          onPrefetchChannel={(id) => { if (!channels.some(channel => channel.id === id && channel.type === "app")) prefetchMessages(id); }}
          onCreateChannel={() => setShowCreate(true)}
          onOpenGroups={() => handleOpenGroups()}
          onBrowseChannels={handleBrowseChannels}
          onStartConversation={handleStartConversation}
          onOpenDm={handleSidebarOpenDm}
          onHideDm={handleHideDm}
          onHideChannel={handleHideChannel}
          onToggleChannelStarred={handleToggleChannelStarred}
          onLogout={handleLogout}
          onUpdated={(updated) => setUser((previous) => ({ ...previous, ...updated }))}
          onOpenSettings={openSettings}
          onOpenApiDocs={openApiDocs}
          onOpenWalkthrough={openWalkthrough}
          onNavigateBack={navigateBack}
          onNavigateForward={navigateForward}
          canNavigateBack={historyBounds.back}
          canNavigateForward={historyBounds.forward}
          onToggleMode={toggleMode}
            search={{
              inputRef: searchRef,
              channels: visibleChannels,
              myChannelIds,
              users,
              recents,
              currentChannelActions,
              onPickChannel: handlePickChannel,
              onFindChannels: findSearchChannels,
              onPickUser: handlePickUser,
              onPickDm: handlePickDm,
              onQuickAction: handleQuickAction,
              onSearchMessages: handleSearchMessages,
              activeConversationId: activeChannel?.id || null,
              submittedQuery: searchQuery,
            }}
          />
          </AppErrorBoundary>

          {/* Backdrop closes the nav drawer on narrow screens. */}
          <div className="nav-backdrop" data-testid="nav-backdrop" onClick={() => setNavOpen(false)} />

          <WorkspaceContent
          isRestoringLocation={!locationRestored}
          view={view}
          groups={view === "groups" ? {
            openGroup: groupToOpen,
            onClose: () => handleViewSelect(activeChannel?.type === "dm" ? "dms" : "home"),
            onOpenProfile: setProfileUser,
          } : null}
          onOpenNavigation={() => setNavOpen(true)}
          search={{
            inputRef: searchRef,
            query: searchQuery,
            channels: visibleChannels,
            myChannelIds,
            recents,
            onPickChannel: handlePickChannel,
            onFindChannels: findSearchChannels,
            onPickUser: handlePickUser,
            onPickDm: handlePickDm,
            onAddPeople: () => setShowAddPeople(true),
            onQuickAction: handleQuickAction,
            onSearchMessages: handleSearchMessages,
            onJump: handleSearchJump,
            onClose: () => {
              searchRef.current?.clear();
              setSearchQuery(null);
              navigate(workspacePath({
                view,
                convId: activeChannel?.id || null,
                convName: conversationRouteName(activeChannel),
                convType: activeChannel?.type || null,
              }));
            },
          }}
          browse={{
            joinedIds: myPublicChannelIdSet,
            hiddenIds: hidden,
            onOpen: (channel) => {
              handlePickChannel(channel);
              setNavOpen(false);
            },
            onJoin: handleJoinChannel,
            onCreate: () => setShowCreate(true),
            onCatalog: cacheCatalogChannels,
            onCounts: setCatalogCounts,
          }}
          feeds={{
            workspace,
            user,
            users,
            emojis,
            onJump: handleJump,
            onActivityLoaded: syncActivity,
            onActivityReady: handleActivityReady,
            onUnsave: (id) => setSavedIds((previous) => {
              const next = new Set(previous);
              next.delete(id);
              return next;
            }),
            settings: {
              user,
              workspace,
              onWorkspaceUpdated: setWorkspace,
              users,
              theme,
              themes: THEMES,
              onSelectTheme: setTheme,
              mode,
              onSelectMode: setMode,
              onUpdated: (updated) => setUser((previous) => ({ ...previous, ...updated })),
              onIntegrationsChanged: () => queryClient.invalidateQueries({ queryKey: workspaceKeys.channels }),
              onClose: closeSettings,
              settingsTab: currentRoute(location).settingsTab || "account",
              onSettingsTabChange: changeSettingsTab,
              onOpenApiDocs: openApiDocs,
            },
          }}
          conversation={{
            channel: activeChannel,
            composerFocusRequest,
            recoveryEpoch,
            cachedMessages: activeChannel ? getCachedMessages(activeChannel.id) : null,
            initialScrollState: activeInitialScrollState,
            hasUnread: activeUnreadCount > 0,
            user,
            users,
            channels: visibleChannels,
            forwardChannels: channels.filter(channel => channel.type !== "app"),
            dms,
            customEmojis: emojis,
            mode,
            savedIds,
            onToggleSave: handleToggleSave,
            onCacheMessages: cacheMessages,
            onRememberScroll: rememberScrollState,
            onScrollToBottomTargetConsumed: clearScrollToBottomTarget,
            onOpenProfile: openProfile,
            onOpenGroup: handleOpenGroups,
            onOpenChannel: handleOpenChannelTag,
            onFindChannels: findMentionChannels,
            onSearchInChannel: (channelName) => searchRef.current?.searchInChannel(channelName),
            onOpenForwardedDm: (target, channel) => handleOpenDm(target, false, "dms", channel),
            onToast: setToast,
            onDmsChanged: refreshDms,
            isStarred: activeChannel?.type === "dm" && starredIds.has(activeChannel.dmUserId),
            onToggleStarred: handleToggleStarred,
            isChannelStarred: (activeChannel?.type !== "dm" || isGroupDmChannel(activeChannel))
              && starredChannelIds.has(activeChannel?.id),
            onToggleChannelStarred: handleToggleChannelStarred,
            jumpMessageId,
            scrollToBottomTarget,
            canJumpToForward,
            onJumpToMessage: handleJumpToMessage,
            onJumpConsumed: () => setJumpMessageId(null),
            onAddCustomEmoji: () => setShowAddEmoji(true),
            onAddPeople: () => setShowAddPeople(true),
            onPromoteManager: handlePromoteManager,
            onRemoveMember: handleRemoveMember,
            onLeave: handleLeaveChannel,
            onDeleteChannel: handleDeleteChannel,
            onChangeVisibility: handleChangeVisibility,
            onChannelUpdated: upsertChannel,
            onJoin: handleJoinChannel,
            onRead: handleRead,
            openThreadId: activeChannel && openThreadReq?.channelId === activeChannel.id ? openThreadReq.rootId : null,
            openThreadJumpMessageId: activeChannel && openThreadReq?.channelId === activeChannel.id ? openThreadReq.messageId : null,
            onThreadOpened: () => setOpenThreadReq(null),
          }}
            channelViewRef={channelViewRef}
          />
        </div>
      </div>
      <WorkspaceOverlays
        user={user}
        users={users}
        activeChannel={activeChannel}
        customEmojis={emojis}
        onlineIds={onlineIds}
        starredIds={starredIds}
        workspace={workspace}
        theme={theme}
        themes={THEMES}
        mode={mode}
        showCreate={showCreate}
        appChannelsEnabled={workspace.appChannelsEnabled !== false}
        showNewMessage={showNewMessage}
        showAddPeople={showAddPeople}
        showAddEmoji={showAddEmoji}
        showSettings={showSettings}
        showApiDocs={showApiDocs}
        profileUser={profileUser}
        showTour={showTour}
        toast={toast}
        onCreateChannel={handleCreateChannel}
        onWorkspaceUpdated={setWorkspace}
        onStartDm={handleStartDm}
        onPrepareDm={handlePrepareDm}
        onAddMember={handleAddMember}
        onEmojiCreated={handleEmojiCreated}
        onSelectTheme={setTheme}
        onSelectMode={setMode}
        onUserUpdated={(updated) => setUser((previous) => ({ ...previous, ...updated }))}
        onToggleStarred={handleToggleStarred}
        onOpenDm={(target) => {
          setProfileUser(null);
          handleOpenDm(target);
        }}
        onOpenGroup={(group) => {
          setProfileUser(null);
          handleOpenGroups(group);
        }}
        onOpenApiDocs={openApiDocs}
        onFinishTour={finishTour}
        onClose={{
          create: () => setShowCreate(false),
          newMessage: () => setShowNewMessage(false),
          addPeople: () => setShowAddPeople(false),
          addEmoji: () => setShowAddEmoji(false),
          settings: closeSettings,
          apiDocs: closeApiDocs,
          profile: () => setProfileUser(null),
          toast: () => setToast(null),
        }}
      />
      {showDesktopChannelNotice && <Modal title={t("appChannelDesktopOnlyTitle")} onClose={() => setShowDesktopChannelNotice(false)}>
        <p className="settings-hint">{t("appChannelDesktopOnlyHint")}</p>
        <ModalActions><Button variant="primary" onClick={() => setShowDesktopChannelNotice(false)}>{t("ok")}</Button></ModalActions>
      </Modal>}
      {showSessionExpiredDialog ? <SessionExpiredDialog onSignOut={handleLogout} /> : null}
    </div>
    </RemindersProvider>
    </HonorsRecipientsContext.Provider>
  );
}
