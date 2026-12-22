import { lazy, Suspense } from "react";
import { BUILT_IN_GIT_EMOJIS } from "../lib/gitEmojis.js";
import AppErrorBoundary from "./AppErrorBoundary.js";

// These surfaces are interaction-driven and are not needed to paint the
// workspace. Keep them out of the initial route chunk until they are opened.
const AddEmojiModal = lazy(() => import("./AddEmojiModal.js"));
const AddPeopleModal = lazy(() => import("./AddPeopleModal.js"));
const ApiDocsPage = lazy(() => import("./ApiDocsPage.js"));
const CreateChannelModal = lazy(() => import("./CreateChannelModal.js"));
const SettingsModal = lazy(() => import("./SettingsModal.js"));
const NewMessageModal = lazy(() => import("./NewMessageModal.js"));
const UserProfileModal = lazy(() => import("./UserProfileModal.js"));
const Walkthrough = lazy(() => import("./Walkthrough.js"));

export default function WorkspaceOverlays({
  user,
  users,
  activeChannel,
  customEmojis,
  onlineIds,
  starredIds,
  theme,
  themes,
  mode,
  showCreate,
  appChannelsEnabled,
  workspace,
  showNewMessage,
  showAddPeople,
  showAddEmoji,
  showSettings,
  showApiDocs,
  profileUser,
  showTour,
  toast,
  onCreateChannel,
  onWorkspaceUpdated,
  onStartDm,
  onPrepareDm,
  onAddMember,
  onEmojiCreated,
  onSelectTheme,
  onSelectMode,
  onUserUpdated,
  onToggleStarred,
  onOpenDm,
  onOpenGroup,
  onOpenApiDocs,
  onFinishTour,
  onClose,
}) {
  const isGroupDm = activeChannel?.type === "dm"
    && (activeChannel.members?.length > 2 || activeChannel.participants?.length > 2);
  const canAddPeople = activeChannel
    && activeChannel.name?.toLowerCase() !== "general"
    && (activeChannel.type !== "dm" || (isGroupDm && (activeChannel.members?.length || activeChannel.participants?.length || 0) < 10));

  return (
    <Suspense fallback={null}>
      {showCreate ? <CreateChannelModal appChannelsEnabled={appChannelsEnabled} onCreate={onCreateChannel} onClose={onClose.create} /> : null}
      {showNewMessage ? (
        <NewMessageModal
          currentUserId={user.id}
          currentUserIsAdmin={user.isAdmin}
          users={users}
          customEmojis={customEmojis}
          mode={mode}
          onPrepare={onPrepareDm}
          onStart={onStartDm}
          onClose={onClose.newMessage}
        />
      ) : null}
      {showAddPeople && canAddPeople ? (
        <AddPeopleModal channel={activeChannel} users={users} onAdd={onAddMember} onClose={onClose.addPeople} />
      ) : null}
      {showAddEmoji ? (
        <AddEmojiModal
          existing={[...BUILT_IN_GIT_EMOJIS, ...customEmojis]}
          onCreated={onEmojiCreated}
          onClose={onClose.addEmoji}
        />
      ) : null}
      {showSettings ? (
        <AppErrorBoundary fallback="Settings could not be loaded.">
        <SettingsModal
          user={user}
          workspace={workspace}
          users={users}
          theme={theme}
          themes={themes}
          onSelectTheme={onSelectTheme}
          mode={mode}
          onSelectMode={onSelectMode}
          onUpdated={onUserUpdated}
          onClose={onClose.settings}
          onWorkspaceUpdated={onWorkspaceUpdated}
          onOpenApiDocs={onOpenApiDocs}
        />
        </AppErrorBoundary>
      ) : null}
      {showApiDocs ? <AppErrorBoundary fallback="The API reference could not be loaded."><ApiDocsPage onClose={onClose.apiDocs} /></AppErrorBoundary> : null}
      {profileUser ? (
        <AppErrorBoundary resetKey={profileUser.id} fallback="This profile could not be loaded.">
        <UserProfileModal
          user={profileUser}
          currentUserId={user.id}
          online={onlineIds.has(profileUser.id)}
          isStarred={starredIds.has(profileUser.id)}
          onToggleStarred={() => onToggleStarred(profileUser.id)}
          onMessage={onOpenDm}
          onOpenGroup={onOpenGroup}
          onClose={onClose.profile}
        />
        </AppErrorBoundary>
      ) : null}
      {showTour ? <Walkthrough onClose={onFinishTour} /> : null}
      {toast ? <div className={`toast${toast.tone === "error" ? " toast-error" : ""}${toast.action ? " toast-action" : ""}`} role={toast.tone === "error" ? "alert" : "status"} onClick={toast.action || onClose.toast}>{typeof toast === "string" ? toast : <>{toast.artwork && <img className="honors-toast-art" src={toast.artwork} alt="" />}{toast.message}</>}</div> : null}
    </Suspense>
  );
}
