import { lazy, Suspense, useRef } from "react";
import { useI18n } from "../lib/i18n.js";
import AnimatedLoadingLabel from "./AnimatedLoadingLabel.jsx";
import AppErrorBoundary from "./AppErrorBoundary.js";

// Conversation history, feeds, and browse/search results pull in markdown,
// sanitization, and message interaction code. Load each surface when selected
// so the navigation shell can become interactive without that graph.
const ActivityFeed = lazy(() => import("./ActivityFeed.js"));
const Calendar = lazy(() => import("./Calendar.js"));
const ChannelBrowser = lazy(() => import("./ChannelBrowser.js"));
const ChannelView = lazy(() => import("./ChannelView.js"));
const AppChannelView = lazy(() => import("./AppChannelView.js"));
const GroupsPanel = lazy(() => import("./GroupsPanel.js"));
const SavedFeed = lazy(() => import("./SavedFeed.js"));
const RemindersFeed = lazy(() => import("./Reminders.js"));
const SearchResults = lazy(() => import("./SearchResults.js"));
const SettingsModal = lazy(() => import("./SettingsModal.js"));

export default function WorkspaceContent({ isRestoringLocation = false, view, groups, search, browse, feeds, conversation, channelViewRef }) {
  const { t } = useI18n();
  const activeChannel = conversation.channel;

  return (
    <div className="chat-pane">
      {isRestoringLocation ? (
        <div className="empty-pane" data-testid="workspace-route-loading" role="status" aria-label={t("loading")}><AnimatedLoadingLabel label={t("loading")} /></div>
      ) : (
        <ActiveWorkspaceView
          view={view}
          groups={groups}
          search={search}
          browse={browse}
          feeds={feeds}
          conversation={conversation}
          channelViewRef={channelViewRef}
          appChannelsEnabled={feeds.workspace?.appChannelsEnabled !== false}
          t={t}
        />
      )}
    </div>
  );
}

function ActiveWorkspaceView({ view, groups, search, browse, feeds, conversation, channelViewRef, appChannelsEnabled, t }) {
  let content;
  if (groups) {
    content = <GroupsPanel {...groups} />;
  } else if (search.query) {
    content = <SearchResults query={search.query} onSearch={search.onSearchMessages} onJump={search.onJump} onClose={search.onClose} />;
  } else if (view === "calendar") {
    content = <Calendar key={feeds.user.id} userId={feeds.user.id} users={feeds.users} nonWorkingDays={feeds.workspace?.calendarNonWorkingDays} />;
  } else if (view === "browse") {
    content = (
      <ChannelBrowser
        joinedIds={browse.joinedIds}
        hiddenIds={browse.hiddenIds}
        onOpen={browse.onOpen}
        onJoin={browse.onJoin}
        onCreate={browse.onCreate}
        onCatalog={browse.onCatalog}
        onCounts={browse.onCounts}
      />
    );
  } else if (view === "activity") {
    content = (
      <ActivityFeed
        user={feeds.user}
        users={feeds.users}
        customEmojis={feeds.emojis}
        onJump={feeds.onJump}
        onLoaded={feeds.onActivityLoaded}
        onReady={feeds.onActivityReady}
      />
    );
  } else if (view === "saved") {
    content = (
      <SavedFeed
        user={feeds.user}
        users={feeds.users}
        customEmojis={feeds.emojis}
        onJump={feeds.onJump}
        onUnsave={feeds.onUnsave}
      />
    );
  } else if (view === "reminders") {
    content = <RemindersFeed />;
  } else if (view === "settings") {
    content = <SettingsModal {...feeds.settings} />;
  } else if (!conversation.channel || (view !== "home" && conversation.channel.type !== "dm")) {
    content = (
      <div className="empty-pane">
        {view === "dms" ? t("selectConversation") : t("searchToStartConversation")}
      </div>
    );
  } else {
    const { channel, ...props } = conversation;
    content = channel.type === "app"
      ? <AppChannelView key={channel.id} channel={channel} enabled={appChannelsEnabled} {...props} />
      : <ChannelView ref={channelViewRef} key={channel.id} channel={channel} {...props} />;
  }

  return <AppErrorBoundary
    resetKey={`${view}:${conversation.channel?.id || ""}:${search.query || ""}:${groups?.openGroup?.id || ""}`}
    fallback="This panel could not be loaded. The rest of Echo is still available."
  >
    <Suspense fallback={<div className="empty-state"><p role="status" aria-label={t("loading")}><AnimatedLoadingLabel label={t("loading")} /></p></div>}>{content}</Suspense>
  </AppErrorBoundary>;
}
