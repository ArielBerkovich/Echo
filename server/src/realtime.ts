import { roomFor, userRoom } from "./lib/rooms.js";

// Holds the Socket.IO instance so REST routes can emit real-time events.
let io = null;

export function setIO(instance) {
  io = instance;
}

export function getIO() {
  return io;
}

export function emitToChannel(channelId, event, payload) {
  const target = io?.to(roomFor(channelId));
  if (payload?.channel?.type === "app") target?.except("web-client").emit(event, payload);
  else target?.emit(event, payload);
}

// Emit to a single user's personal room (all of their connected tabs).
export function emitToUser(userId, event, payload) {
  const target = io?.to(userRoom(userId));
  if (payload?.channelType === "app" || payload?.channel?.type === "app") target?.except("web-client").emit(event, payload);
  else target?.emit(event, payload);
}

// Pull a user's connected sockets into a channel room so they receive its live
// messages immediately (e.g. right after being added to the channel).
export function joinUserToChannel(userId, channelId) {
  io?.in(userRoom(userId)).socketsJoin(roomFor(channelId));
}

// Remove a user's connected sockets from a channel room (e.g. after the creator
// removes them) so they stop receiving its live messages.
export function removeUserFromChannel(userId, channelId) {
  io?.in(userRoom(userId)).socketsLeave(roomFor(channelId));
}

// Refresh the cached user document held by each of a user's connected sockets.
export async function syncUserSockets(user) {
  if (!io) return;
  const sockets = await io.in(userRoom(user._id.toString())).fetchSockets().catch(() => []);
  for (const socket of sockets) {
    const live = socket;
    if (!live.user) continue;
    live.user.displayName = user.displayName;
    live.user.avatarKey = user.avatarKey;
    live.user.isAdmin = user.isAdmin;
    live.user.mustResetPassword = user.mustResetPassword;
    live.user.onboarded = user.onboarded;
    live.user.activitySeenAt = user.activitySeenAt;
  }
}

// Revoke every live transport for a user after an identity or credential
// replacement. The next connection must authenticate with the new tokenVersion.
export async function disconnectUserSockets(userId) {
  if (!io) return;
  io.in(userRoom(userId.toString())).disconnectSockets(true);
}

// Broadcast to every connected socket (e.g. a new workspace-wide custom emoji).
export function emitAll(event, payload) {
  if (payload?.channel?.type === "app") io?.except("web-client").emit(event, payload);
  else io?.emit(event, payload);
}
