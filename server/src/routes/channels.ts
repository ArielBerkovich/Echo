import { getAISettings } from "../services/aiSettings.js";
import { summarizeThreadDiscussion } from "../services/threadSummaryService.js";
import { Router } from "express";
import mongoose from "mongoose";
import { canParticipateInChannel, canPostToChannel, Channel, isChannelManager } from "../models/Channel.js";
import { Message } from "../models/Message.js";
import { User } from "../models/User.js";
import { Read } from "../models/Read.js";
import {
  emitAll,
  emitToChannel,
  emitToUser,
  joinUserToChannel,
  removeUserFromChannel,
} from "../realtime.js";
import { sanitizeAttachments, attachmentLimitError, sanitizeSurvey, surveyError, sanitizeRetro, retroError } from "../deliver.js";
import { cardError, sanitizeCard } from "../lib/messageCard.js";
import { normalizeChannelName } from "../automation.js";
import { ActivityEvent } from "../models/ActivityEvent.js";
import { isValidChannelName } from "../lib/channelName.js";
import { CustomEmoji } from "../models/CustomEmoji.js";
import { editMessage, reactToMessage, voteInSurvey } from "../services/messageActionService.js";
import { getThreadMessages, listPinnedMessages } from "../services/messageQueryService.js";
import { queryChannelHistory } from "../services/messageHistoryService.js";
import { getThreadFollow, markRead, setThreadFollow } from "../services/userStateService.js";
import {
  addChannelMember,
  deleteChannel,
  setChannelArchived,
  createChannel,
  joinChannel,
  leaveChannel,
  promoteChannelManager,
  removeChannelMember,
} from "../services/channelService.js";
import { sendMessage } from "../services/messageService.js";
import { isValidObjectId } from "../lib/objectId.js";
import { decodePathValue } from "../lib/uri.js";
import { WorkspaceSettings } from "../models/WorkspaceSettings.js";
import { dispatchActionWebhook, ensureActionBot, sanitizeMessageActions } from "../actionRequests.js";
import { dispatchQuestionnaireWebhook, questionnaireError, sanitizeQuestionnaire, sanitizeQuestionnaireAnswers } from "../questionnaire.js";

// Whitelist attachment fields (keys produced by /api/uploads). Mirrors the
// socket sender so the REST and realtime paths behave identically.
// Create a system log message (e.g. "joined the channel") and broadcast it live.
async function logSystem(channelId, authorId, body) {
  const msg = await Message.create({ channel: channelId, author: authorId, body, kind: "system" });
  await msg.populate("author");
  emitToChannel(channelId.toString(), "message:new", {
    ...msg.toPublicJSON(),
    replyCount: 0,
    lastReplyAt: null,
  });
  return msg;
}

// Attach an `unread` count (messages from others since the user last read) to
// each channel doc, returning plain public objects.
async function withUnread(channels, userId) {
  if (channels.length === 0) return [];
  const ids = channels.map((c) => c._id);
  const reads = await Read.find({ user: userId, channel: { $in: ids }, thread: null });
  const readMap = new Map(reads.map((r) => [r.channel.toString(), r.lastReadAt]));

  // One aggregation for all channels: count messages from others newer than
  // each channel's last-read time (instead of a countDocuments per channel).
  const counts = await Message.aggregate([
    { $match: { kind: { $ne: "system" }, $or: ids.map((id) => ({ channel: id, author: { $ne: userId }, createdAt: { $gt: readMap.get(id.toString()) || new Date(0) } })) } },
    { $group: { _id: "$channel", unread: { $sum: 1 } } },
  ]);
  const countMap = new Map(counts.map((c) => [c._id.toString(), c.unread]));

  return channels.map((c) => ({ ...c.toPublicJSON(), unread: countMap.get(c._id.toString()) || 0 }));
}
import { config } from "../config.js";
import { requireAuth } from "../middleware/requireAuth.js";

export const channelsRouter = Router();
channelsRouter.use(requireAuth);

channelsRouter.use(async (req, _res, next) => {
  try {
    const settings = await WorkspaceSettings.findById("workspace").select("appChannelsEnabled").lean();
    req.appChannelsEnabled = settings?.appChannelsEnabled !== false;
    next();
  } catch (error) {
    next(error);
  }
});

function supportsAppChannels(req) {
  return req.appChannelsEnabled && req.get("X-Echo-App-Channels") === "1";
}

channelsRouter.param("id", async (req, res, next, id) => {
  try {
    if (!supportsAppChannels(req) && isValidObjectId(id) &&
        await Channel.exists({ _id: id, type: "app" })) {
      return res.status(404).json({ error: "channel not found" });
    }
    next();
  } catch (error) {
    next(error);
  }
});

// Follow a specific thread for notifications. Thread follows are per-user and
// remain active even when the containing conversation is muted.
channelsRouter.get("/:channelId/threads/:threadId/follow", async (req, res) => {
  const { channelId, threadId } = req.params;
  if (!isValidObjectId(channelId) || !isValidObjectId(threadId)) return res.status(404).json({ error: "thread not found" });
  const channel = await Channel.findById(channelId).select("members type isArchived");
  const root = await Message.findOne({ _id: threadId, channel: channelId, parentId: null }).select("_id");
  if (!channel || !root || !canParticipateInChannel(channel, req.user._id)) return res.status(404).json({ error: "thread not found" });
  const preference = await getThreadFollow({ userId: req.user._id, threadId: root._id });
  res.json({
    threadId: root._id.toString(),
    ...preference,
  });
});

channelsRouter.put("/:channelId/threads/:threadId/follow", async (req, res) => {
  const { channelId, threadId } = req.params;
  if (!isValidObjectId(channelId) || !isValidObjectId(threadId)) {
    return res.status(404).json({ error: "thread not found" });
  }
  const channel = await Channel.findById(channelId).select("members type isArchived");
  const root = await Message.findOne({ _id: threadId, channel: channelId, parentId: null }).select("_id");
  if (!channel || !root || !canParticipateInChannel(channel, req.user._id)) {
    return res.status(404).json({ error: "thread not found" });
  }
  const following = req.body?.following;
  if (following !== true && following !== false && following !== null) {
    return res.status(400).json({ error: "following must be true, false, or null" });
  }
  const result = await setThreadFollow({ userId: req.user._id, threadId: root._id, channelId: channel._id, following });
  res.json({ threadId: root._id.toString(), ...result });
});

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function decodeCatalogCursor(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(raw), "base64url").toString("utf8"));
    if (typeof parsed?.name !== "string" || !isValidObjectId(parsed?.id)) return null;
    return { name: parsed.name, id: new mongoose.Types.ObjectId(parsed.id) };
  } catch {
    return null;
  }
}

function encodeCatalogCursor(channel) {
  return Buffer.from(JSON.stringify({ name: channel.name, id: channel._id.toString() })).toString("base64url");
}

async function listCatalogPage(req, res) {
  const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit || "50"), 10) || 50, 1), 100);
  const membership = ["joined", "available", "archived"].includes(String(req.query.membership))
    ? String(req.query.membership)
    : "all";
  const q = String(req.query.q || "").trim().slice(0, 100);
  const cursor = decodeCatalogCursor(req.query.cursor);
  if (req.query.cursor && !cursor) {
    return res.status(400).json({ error: "invalid channel catalog cursor" });
  }

  const archived = membership === "archived";
  const publicTypes = supportsAppChannels(req) ? [{ type: "public" }, { type: "app", appVisibility: "public" }] : [{ type: "public" }];
  const match = archived
    ? { isArchived: true, archivedAt: { $ne: null }, $and: [{ $or: [{ type: "public" }, { type: "private", members: req.user._id }] }] }
    : { isArchived: false, $and: [{ $or: publicTypes }] };
  if (q) {
    const pattern = new RegExp(escapeRegex(q), "i");
    match.$and = [...(match.$and || []), { $or: [{ name: pattern }, { topic: pattern }, { description: pattern }] }];
  }

  const membershipMatch =
    membership === "joined" ? { joined: true } : membership === "available" ? { joined: false } : null;
  const cursorMatch = cursor
    ? {
        $or: [
          { name: { $gt: cursor.name } },
          { name: cursor.name, _id: { $gt: cursor.id } },
        ],
      }
    : null;

  const [result] = await Channel.aggregate([
    { $match: match },
    {
      $project: {
        name: 1,
        type: 1,
        appVisibility: 1,
        topic: { $ifNull: ["$topic", ""] },
        description: { $ifNull: ["$description", ""] },
        isArchived: 1,
        archivedAt: 1,
        members: 1,
        createdBy: 1,
        managers: 1,
        readOnly: { $eq: ["$readOnly", true] },
        createdAt: 1,
        memberCount: { $size: { $ifNull: ["$members", []] } },
        joined: { $in: [req.user._id, { $ifNull: ["$members", []] }] },
      },
    },
    {
      $facet: {
        counts: [
          {
            $group: {
              _id: null,
              all: { $sum: 1 },
              joined: { $sum: { $cond: ["$joined", 1, 0] } },
              available: { $sum: { $cond: ["$joined", 0, 1] } },
            },
          },
        ],
        channels: [
          ...(membershipMatch ? [{ $match: membershipMatch }] : []),
          ...(cursorMatch ? [{ $match: cursorMatch }] : []),
          { $sort: { name: 1, _id: 1 } },
          { $limit: limit + 1 },
        ],
      },
    },
  ]);

  const docs = result?.channels || [];
  const hasMore = docs.length > limit;
  const pageDocs = hasMore ? docs.slice(0, limit) : docs;
  const last = pageDocs.at(-1);
  const counts = result?.counts?.[0] || { all: 0, joined: 0, available: 0 };
  return res.json({
    channels: pageDocs.map((channel) => ({
      id: channel._id.toString(),
      name: channel.name,
      type: channel.type,
      appVisibility: channel.appVisibility || null,
      topic: channel.topic,
      description: channel.description,
      readOnly: channel.readOnly,
      memberCount: channel.memberCount,
      joined: channel.joined,
      createdAt: channel.createdAt,
      isArchived: !!channel.isArchived,
      archivedAt: channel.archivedAt || null,
      ...(archived ? { members: channel.members.map(String), createdBy: String(channel.createdBy), managers: (channel.managers || []).map(String) } : {}),
    })),
    counts: {
      all: counts.all || 0,
      joined: counts.joined || 0,
      available: counts.available || 0,
    },
    page: {
      hasMore,
      nextCursor: hasMore && last ? encodeCatalogCursor(last) : null,
    },
  });
}

// GET /api/channels — public channels plus any private ones the user belongs to.
channelsRouter.get("/", async (req, res) => {
  // ?scope=all → browsable public channels (for search); default → your channels.
  if (req.query.scope === "all") {
    // The paginated catalog is opt-in so older clients and API consumers that
    // expect the complete legacy response remain compatible.
    if (
      req.query.catalog === "1" ||
      req.query.limit !== undefined ||
      req.query.cursor !== undefined ||
      req.query.q !== undefined ||
      req.query.membership !== undefined
    ) {
      return listCatalogPage(req, res);
    }
    const all = await Channel.find({ isArchived: false, $or: supportsAppChannels(req) ? [{ type: "public" }, { type: "app", appVisibility: "public" }] : [{ type: "public" }] }).sort({ name: 1 });
    return res.json({ channels: all.map((c) => c.toPublicJSON()) });
  }
  const channels = await Channel.find({
    isArchived: false,
    type: { $nin: supportsAppChannels(req) ? ["dm"] : ["dm", "app"] },
    members: req.user._id, // only channels you belong to
  }).sort({ name: 1 });
  res.json({ channels: await withUnread(channels, req.user._id) });
});

// Mention autocomplete deliberately exposes only public channel references,
// including desktop apps, without revealing app URLs or membership metadata.
channelsRouter.get("/mention-suggestions", async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 100);
  const channels = await Channel.find({
    isArchived: false,
    name: new RegExp(escapeRegex(q), "i"),
    $or: supportsAppChannels(req) ? [{ type: "public" }, { type: "app", appVisibility: "public" }] : [{ type: "public" }],
  }).select("name type appVisibility").sort({ name: 1 }).limit(8).lean();
  res.json({ channels: channels.map(channel => ({
    id: channel._id.toString(),
    name: channel.name,
    type: channel.type,
    ...(channel.type === "app" ? { appVisibility: "public" } : {}),
  })) });
});

// GET /api/channels/by-name/:name — resolve a channel id from a CI-friendly
// channel name (with or without a leading #).
channelsRouter.get("/by-name/:name", async (req, res) => {
  const name = normalizeChannelName(req.params.name);
  const channel = await Channel.findOne({ name, $or: [{ isArchived: false }, { archivedAt: { $ne: null } }] });
  if (!channel || (channel.type === "app" && !supportsAppChannels(req))) return res.status(404).json({ error: "channel not found" });
  if (!(channel.type === "public" || (channel.type === "app" && (channel.appVisibility !== "private" || channel.createdBy.equals(req.user._id)))) && !channel.members.some((m) => m.equals(req.user._id))) {
    return res.status(403).json({ error: "access denied" });
  }
  res.json({ channel: channel.toPublicJSON() });
});

// POST /api/channels — create a channel; creator becomes the first member and manager.
channelsRouter.post("/", async (req, res) => {
  const { name, type, kind, readOnly = false, appUrl } = req.body || {};
  if (kind === "app" && !supportsAppChannels(req)) return res.status(403).json({ error: "App channels require Echo Desktop" });
  if (!name) return res.status(400).json({ error: "channel name is required" });
  if (typeof readOnly !== "boolean") {
    return res.status(400).json({ error: "readOnly must be a boolean" });
  }

  const result = await createChannel({ name, type: kind === "app" ? "app" : type === "private" ? "private" : "public", appVisibility: type === "private" ? "private" : "public", appUrl, readOnly, userId: req.user._id });
  if (result.error) return res.status(result.error === "Channel name already exists" ? 409 : 400).json({ error: result.error });
  res.status(201).json(result);
});

// GET /api/channels/:id/name-availability — check a candidate name for a manager.
channelsRouter.get("/:id/name-availability", async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: "channel not found" });
  }
  const channel = await Channel.findById(req.params.id).select("name type isArchived createdBy managers");
  if (!channel || channel.isArchived) return res.status(404).json({ error: "channel not found" });
  if (channel.type === "dm") return res.status(400).json({ error: "direct messages do not have channel names" });
  if (!isChannelManager(channel, req.user._id)) {
    return res.status(403).json({ error: "only the channel creator or a manager can check channel names" });
  }
  const name = typeof req.query.name === "string" ? req.query.name.trim().toLowerCase() : "";
  if (!isValidChannelName(name) || name === "general") {
    return res.status(400).json({ error: "invalid channel name" });
  }
  const existing = await Channel.exists({ name, _id: { $ne: channel._id } });
  res.json({ available: !existing });
});

// POST /api/channels/:id/star — toggle the current user's channel star.
// This is a private navigation preference; it never changes channel access.
channelsRouter.post("/:id/star", async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: "channel not found" });
  }
  const channel = await Channel.findById(req.params.id);
  const isGroupDm = channel?.type === "dm" && channel.members.length > 2;
  if (!channel || channel.isArchived || (channel.type === "dm" && !isGroupDm)) {
    return res.status(404).json({ error: "channel not found" });
  }
  if (!channel.members.some((memberId) => memberId.equals(req.user._id))) {
    return res.status(403).json({ error: "access denied" });
  }

  const channelId = channel._id.toString();
  req.user.starredChannels ||= [];
  const index = req.user.starredChannels.findIndex((id) => id.equals(channel._id));
  let starred;
  if (index >= 0) {
    req.user.starredChannels.splice(index, 1);
    starred = false;
  } else {
    req.user.starredChannels.push(channel._id);
    starred = true;
  }
  await req.user.save();
  emitToUser(req.user._id.toString(), "starred:update", { channelId, starred });
  res.json({ channelId, starred });
});

// POST /api/channels/:id/join — add the current user to a channel's membership.
channelsRouter.post("/:id/join", async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: "channel not found" });
  }
  const result = await joinChannel(req.params.id, req.user._id, supportsAppChannels(req));
  if (result.error) return res.status(result.error === "Private channels are invite-only" ? 403 : 404).json({ error: result.error });
  res.json({ channel: result.channel });
});

// POST /api/channels/:id/members { userId } — add another user to a channel.
channelsRouter.post("/:id/members", async (req, res) => {
  const { userId } = req.body || {};
  if (!isValidObjectId(req.params.id) || !isValidObjectId(userId)) {
    return res.status(400).json({ error: "valid channel id and userId are required" });
  }
  const result = await addChannelMember(req.params.id, req.user._id, userId, supportsAppChannels(req));
  if (result.error) {
    const status = result.error === "User not found" ? 404 : result.error.includes("join") ? 403 : result.error.includes("cannot") || result.error.includes("automatically") ? 400 : 404;
    return res.status(status).json({ error: result.error });
  }
  res.json({ channel: result.channel });
});

// POST /api/channels/:id/managers { userId } — promote a channel member.
channelsRouter.post("/:id/managers", async (req, res) => {
  const { userId } = req.body || {};
  if (!isValidObjectId(req.params.id) || !isValidObjectId(userId)) {
    return res.status(400).json({ error: "valid channel id and userId are required" });
  }
  const result = await promoteChannelManager(req.params.id, req.user._id, userId, supportsAppChannels(req));
  if (result.error) {
    const status = result.error.includes("Only") ? 403 : result.error.includes("not") ? 404 : 400;
    return res.status(status).json({ error: result.error });
  }
  res.json({ channel: result.channel });
});

// POST /api/channels/:id/archive — preserve the channel and its membership.
channelsRouter.post("/:id/archive", async (req, res) => {
  if (!isValidObjectId(req.params.id)) return res.status(404).json({ error: "channel not found" });
  if (typeof req.body?.archived !== "boolean") return res.status(400).json({ error: "archived must be a boolean" });
  const result = await setChannelArchived(req.params.id, req.user._id, req.body.archived);
  if (result.error) return res.status(result.error === "channel not found" ? 404 : result.error.includes("members") ? 403 : 400).json({ error: result.error });
  res.json(result);
});

// DELETE /api/channels/:id/members/:userId — the channel creator removes
// another member from the channel.
channelsRouter.delete("/:id/members/:userId", async (req, res) => {
  const { id, userId } = req.params;
  if (!isValidObjectId(id) || !isValidObjectId(userId)) {
    return res.status(400).json({ error: "valid channel id and userId are required" });
  }
  const result = await removeChannelMember(id, req.user._id, userId, supportsAppChannels(req));
  if (result.error) {
    const status = result.error.includes("Only") ? 403 : result.error.includes("cannot") || result.error.includes("general") ? 400 : 404;
    return res.status(status).json({ error: result.error });
  }
  res.json({ channel: result.channel });
});

// POST /api/channels/:id/leave — remove the current user from a channel.
channelsRouter.post("/:id/leave", async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: "channel not found" });
  }
  const result = await leaveChannel(req.params.id, req.user._id, req.body?.managerId, supportsAppChannels(req));
  if (result.error) {
    const status = result.error.includes("member") ? 403 : result.error.includes("not found") ? 404 : 400;
    return res.status(status).json({ error: result.error });
  }
  res.json({ channel: result.channel });
});

// POST /api/channels/:id/archive — preserve the channel and its membership.
channelsRouter.post("/:id/archive", async (req, res) => {
  if (!isValidObjectId(req.params.id)) return res.status(404).json({ error: "channel not found" });
  if (typeof req.body?.archived !== "boolean") return res.status(400).json({ error: "archived must be a boolean" });
  const result = await setChannelArchived(req.params.id, req.user._id, req.body.archived);
  if (result.error) return res.status(result.error === "channel not found" ? 404 : result.error.includes("members") ? 403 : 400).json({ error: result.error });
  res.json(result);
});

// DELETE /api/channels/:id — archive an empty channel owned by the creator.
channelsRouter.delete("/:id", async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: "channel not found" });
  }
  const result = await deleteChannel(req.params.id, req.user._id, supportsAppChannels(req));
  if (result.error) {
    const status = result.error === "channel not found" ? 404 : result.error.includes("creator") ? 403 : 400;
    return res.status(status).json({ error: result.error });
  }
  res.json({ ok: true });
});

// POST /api/channels/:id/read — mark a channel/DM read up to now. Pass a
// `thread` (root message id) in the body to mark a specific thread read
// instead of the channel's main timeline.
channelsRouter.post("/:id/read", async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: "channel not found" });
  }
  const thread =
    req.body?.thread && isValidObjectId(req.body.thread) ? req.body.thread : null;
  await markRead({ userId: req.user._id, channelId: req.params.id, threadId: thread });
  res.json({ ok: true });
});

// PATCH /api/channels/:id — update channel settings.
//   { type }                  → change visibility (creator only)
//   { name }                  → rename the channel (creator/managers)
//   { topic } / { description } → update info (any member)
//   { readOnly }              → restrict posting to the creator/managers
channelsRouter.patch("/:id", async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: "channel not found" });
  }
  const { name, type, topic, description, readOnly } = req.body || {};
  const channel = await Channel.findById(req.params.id);
  if (!channel) return res.status(404).json({ error: "channel not found" });
  if (channel.isArchived) return res.status(404).json({ error: "channel not found" });
  if (channel.type === "dm") {
    return res.status(400).json({ error: "cannot change a direct message" });
  }
  if (channel.type === "app") {
    if (!isChannelManager(channel, req.user._id)) return res.status(403).json({ error: "only the channel creator or a manager can rename this channel" });
    if (type !== undefined || readOnly !== undefined || topic !== undefined || description !== undefined) {
      return res.status(400).json({ error: "App channels only support renaming" });
    }
  }

  const currentName = channel.name;
  let renamed = false;
  if (name !== undefined) {
    if (!isChannelManager(channel, req.user._id)) {
      return res.status(403).json({ error: "only the channel creator or a manager can rename this channel" });
    }
    if (currentName.toLowerCase() === "general") {
      return res.status(400).json({ error: "the general channel cannot be renamed" });
    }
    if (typeof name !== "string") {
      return res.status(400).json({ error: "channel name must be a string" });
    }
    const normalizedName = name.trim().toLowerCase();
    if (!isValidChannelName(normalizedName)) {
      return res.status(400).json({ error: "Channel names must start with a letter and use lowercase letters, numbers, and single dashes" });
    }
    if (normalizedName === "general") {
      return res.status(400).json({ error: "general is reserved for the default channel" });
    }
    if (normalizedName !== currentName) {
      const existing = await Channel.findOne({ name: normalizedName, _id: { $ne: channel._id } }).select({ _id: 1 }).lean();
      if (existing) return res.status(409).json({ error: "channel name already exists" });
      channel.name = normalizedName;
      renamed = true;
    }
  }

  if (readOnly !== undefined) {
    if (typeof readOnly !== "boolean") {
      return res.status(400).json({ error: "readOnly must be a boolean" });
    }
    if (!isChannelManager(channel, req.user._id)) {
      return res.status(403).json({ error: "only the channel creator or a manager can change posting settings" });
    }
    channel.readOnly = readOnly;
  }

  // Visibility changes are creator-only.
  if (type !== undefined) {
    if (type !== "public" && type !== "private") {
      return res.status(400).json({ error: "type must be 'public' or 'private'" });
    }
    if (!channel.createdBy.equals(req.user._id)) {
      return res.status(403).json({ error: "only the channel creator can change visibility" });
    }
    if (channel.type === "public" && type === "private") {
      return res.status(400).json({ error: "public channels cannot be made private" });
    }
    channel.type = type;
  }

  // Topic/description can be edited by any member of the channel.
  if (topic !== undefined || description !== undefined) {
    const isMember = channel.members.some((m) => m.equals(req.user._id));
    if (!isMember) {
      return res.status(403).json({ error: "join the channel to edit its details" });
    }
    if (topic !== undefined) {
      if (String(topic).length > 250) {
        return res.status(400).json({ error: "topic must be 250 characters or fewer" });
      }
      channel.topic = String(topic).trim();
    }
    if (description !== undefined) {
      if (String(description).length > 2000) {
        return res.status(400).json({ error: "description must be 2000 characters or fewer" });
      }
      channel.description = String(description).trim();
    }
  }

  try {
    await channel.save();
  } catch (err) {
    // The unique index is the final guard against two managers choosing the
    // same name concurrently.
    if (err?.code === 11000 && (err?.keyPattern?.name || err?.keyValue?.name)) {
      return res.status(409).json({ error: "channel name already exists" });
    }
    throw err;
  }
  if (renamed && channel.type !== "app") await logSystem(channel._id, req.user._id, `renamed this channel to #${channel.name}`);
  const updated = channel.toPublicJSON();
  emitToChannel(channel._id.toString(), "channel:update", { channel: updated });
  if (channel.type !== "app" || channel.appVisibility === "public") emitAll("channel:catalog", { channel: updated });
  res.json({ channel: updated });
});

// GET /api/channels/:id — a channel's info, with the creator and members
// resolved to user objects.
channelsRouter.get("/:id", async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: "channel not found" });
  }
  const channel = await Channel.findById(req.params.id);
  if (!channel || (channel.isArchived && !channel.archivedAt)) return res.status(404).json({ error: "channel not found" });
  if (!(channel.type === "public" || (channel.type === "app" && (channel.appVisibility !== "private" || channel.createdBy.equals(req.user._id)))) && !channel.members.some((m) => m.equals(req.user._id))) {
    return res.status(403).json({ error: "access denied" });
  }
  const [memberDocs, creator] = await Promise.all([
    User.find({ _id: { $in: channel.members } }),
    User.findById(channel.createdBy),
  ]);
  res.json({
    channel: channel.toPublicJSON(),
    creator: creator ? creator.toPublicJSON() : null,
    members: memberDocs.map((u) => u.toPublicJSON()),
  });
});

// GET /api/channels/:id/messages?before=<ISO> — paginated history, newest first.
channelsRouter.get("/:id/messages", async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: "channel not found" });
  }
  const channel = await Channel.findById(req.params.id);
  if (!channel || (channel.isArchived && !channel.archivedAt)) return res.status(404).json({ error: "channel not found" });
  if (channel.type === "app") return res.status(400).json({ error: "app channels do not have messages" });

  // Enforce access: private channels and DMs are members-only.
  if (!["public", "app"].includes(channel.type) && !channel.members.some((m) => m.equals(req.user._id))) {
    return res.status(403).json({ error: "access denied" });
  }

  const before = req.query.before ? new Date(String(req.query.before)) : undefined;
  const history = await queryChannelHistory({
    channelId: channel._id,
    limit: config.messagePageSize,
    before: before && !Number.isNaN(before.getTime()) ? before : undefined,
    around: req.query.around && isValidObjectId(req.query.around) ? req.query.around : undefined,
    forwardNote: req.query.forwardNote ? String(req.query.forwardNote) : undefined,
  });
  if (!history) return res.status(404).json({ error: "message not found" });

  // `docs` is newest-first here; the mapping below reverses it to
  // chronological order (oldest at top) for rendering.
  const { docs, statMap } = history;

  const messages = docs.reverse().map((m) => {
    const s = statMap.get(m._id.toString());
    return {
      ...m.toPublicJSON(),
      replyCount: s?.count || 0,
      lastReplyAt: s?.lastReplyAt || null,
      replyParticipantIds: [...new Set((s?.replyParticipantIds || []).map((id) => id.toString()))].slice(0, 2),
    };
  });

  // When the user last read this channel — lets the client open at the first
  // unread message instead of the very bottom.
  const read = await Read.findOne({ user: req.user._id, channel: channel._id, thread: null });
  res.json({ messages, lastReadAt: read?.lastReadAt || null });
});

// GET /api/channels/:id/messages/:msgId/thread — a thread's root + replies.
channelsRouter.get("/:id/messages/:msgId/thread", async (req, res) => {
  if (!isValidObjectId(req.params.id) || !isValidObjectId(req.params.msgId)) {
    return res.status(404).json({ error: "not found" });
  }
  const channel = await Channel.findById(req.params.id);
  if (!channel || (channel.isArchived && !channel.archivedAt)) return res.status(404).json({ error: "channel not found" });
  if (channel.type === "app") return res.status(400).json({ error: "app channels do not have messages" });
  if (channel.type !== "public" && !channel.members.some((m) => m.equals(req.user._id))) {
    return res.status(403).json({ error: "access denied" });
  }

  // Bind the message lookup to the requested channel. Without this condition,
  // a caller who knows a message id could read a private channel's thread by
  // routing the request through any public channel they can access.
  const thread = await getThreadMessages({ channelId: channel._id, messageId: req.params.msgId, resolveParent: false });
  if (!thread) return res.status(404).json({ error: "message not found" });

  res.json({
    parent: thread.root.toPublicJSON(),
    replies: thread.replies.map((reply) => reply.toPublicJSON()),
  });
});

channelsRouter.post("/:id/messages/:msgId/thread-summary", async (req, res) => {
  const aiSettings = await getAISettings();
  if (!aiSettings.enabled) return res.status(404).json({ error: "not found" });
  if (!isValidObjectId(req.params.id) || !isValidObjectId(req.params.msgId)) return res.status(404).json({ error: "thread not found" });
  try {
    const channel = await Channel.findById(req.params.id);
    if (!channel || (channel.isArchived && !channel.archivedAt) || !canParticipateInChannel(channel, req.user._id)) return res.status(404).json({ error: "thread not found" });
    const thread = await getThreadMessages({ channelId: channel._id, messageId: req.params.msgId, resolveParent: false, limit: 1001 });
    if (!thread || thread.root.parentId) return res.status(404).json({ error: "thread not found" });
    if (thread.replies.length > 1000) return res.status(413).json({ error: "This thread is too long to summarize." });
    res.json(await summarizeThreadDiscussion(thread, aiSettings));
  } catch (error) {
    console.error("Thread summary request failed:", error.message);
    const timeout = error.name === "TimeoutError";
    res.status(error.status || (timeout ? 504 : 502)).json({ error: error.status ? error.message : timeout ? "The summary request timed out." : "The summary provider could not complete the request. Try again or check the provider configuration." });
  }
});

// GET /api/channels/:id/pinned — all pinned messages, oldest pin first.
channelsRouter.get("/:id/pinned", async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: "channel not found" });
  }
  const channel = await Channel.findById(req.params.id);
  if (!channel) return res.status(404).json({ error: "channel not found" });
  if (channel.type !== "public" && !channel.members.some((m) => m.equals(req.user._id))) {
    return res.status(403).json({ error: "access denied" });
  }
  const docs = await listPinnedMessages(channel._id);
  res.json({ messages: docs.map((m) => m.toPublicJSON()) });
});

// GET /api/channels/:id/files — attachments in a conversation, newest first.
// Unlike message history this includes thread replies, because a file shared in
// a thread is still shared with the whole conversation.
channelsRouter.get("/:id/files", async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: "channel not found" });
  }
  const channel = await Channel.findById(req.params.id);
  if (!channel || (channel.isArchived && !channel.archivedAt)) return res.status(404).json({ error: "channel not found" });
  if (channel.type !== "public" && !channel.members.some((m) => m.equals(req.user._id))) {
    return res.status(403).json({ error: "access denied" });
  }

  const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit || "50"), 10) || 50, 1), 100);
  const query = { channel: channel._id, "attachments.0": { $exists: true } };
  if (req.query.before) {
    const before = new Date(String(req.query.before));
    if (!Number.isNaN(before.getTime())) query.createdAt = { $lt: before };
  }
  const docs = await Message.find(query).sort({ createdAt: -1 }).limit(limit).populate("author");
  const files = docs.flatMap((message) => {
    const publicMessage = message.toPublicJSON();
    return publicMessage.attachments.map((attachment) => ({
      ...attachment,
      // Use the public message id explicitly: attachment filenames and object
      // keys can repeat (for example after a forward), but this origin cannot.
      id: `${publicMessage.id}:${attachment.key}`,
      messageId: publicMessage.id,
      createdAt: publicMessage.createdAt,
      author: publicMessage.author,
      parentId: publicMessage.parentId,
    }));
  });
  res.json({ files, nextBefore: docs.length === limit ? docs[docs.length - 1].createdAt : null });
});

// POST /api/channels/:id/messages — send a message (REST equivalent of the
// `message:send` socket event). Body: { body, parentId?, broadcastToChannel?, attachments? }.
channelsRouter.post("/:id/messages", async (req, res) => {
  if (req.body?.body !== undefined && typeof req.body.body !== "string") return res.status(400).json({ error: "body must be text" });
  const text = String(req.body?.body || "").trim();
  if (text.length > 4000) return res.status(400).json({ error: "message body must be 4000 characters or fewer" });
  const survey = sanitizeSurvey(req.body?.survey);
  const retro = sanitizeRetro(req.body?.retro);
  const card = sanitizeCard(req.body?.card);
  const actions = req.body?.actions === undefined ? null : sanitizeMessageActions(req.body.actions);
  const questionnaire = req.body?.questionnaire === undefined ? null : sanitizeQuestionnaire(req.body.questionnaire);
  const invalidCard = cardError(req.body?.card);
  if (surveyError(req.body?.survey)) return res.status(400).json({ error: surveyError(req.body?.survey) });
  if (retroError(req.body?.retro)) return res.status(400).json({ error: retroError(req.body?.retro) });
  if (invalidCard) return res.status(400).json({ error: invalidCard });
  if (req.body?.actions !== undefined && !actions) return res.status(400).json({ error: "invalid message actions or webhook URL" });
  if (req.body?.questionnaire !== undefined && questionnaireError(req.body.questionnaire)) return res.status(400).json({ error: questionnaireError(req.body.questionnaire) });
  if (actions && questionnaire) return res.status(400).json({ error: "send either actions or a questionnaire in a message, not both" });
  const attachmentError = attachmentLimitError(req.body?.attachments);
  if (attachmentError) return res.status(400).json({ error: attachmentError });
  const files = sanitizeAttachments(req.body?.attachments);
  if (!text && files.length === 0 && !survey && !retro && !card && !actions && !questionnaire) {
    return res.status(400).json({ error: "message needs text, an attachment, or a card" });
  }
  const channelKey = decodePathValue(String(req.params.id));
  if (channelKey === null) return res.status(400).json({ error: "invalid channel name" });
  if (req.body?.broadcastToChannel !== undefined && typeof req.body.broadcastToChannel !== "boolean") return res.status(400).json({ error: "broadcastToChannel must be a boolean" });
  const channel = isValidObjectId(channelKey)
    ? await Channel.findById(channelKey)
    : await Channel.findOne({ name: normalizeChannelName(channelKey) });
  if (!channel || channel.isArchived) return res.status(404).json({ error: "channel not found" });
  if (channel.type === "app") return res.status(400).json({ error: "app channels do not support messages" });
  if (channel.type !== "public" && !channel.members.some((m) => m.equals(req.user._id))) {
    return res.status(403).json({ error: "access denied" });
  }
  if (!canParticipateInChannel(channel, req.user._id)) {
    return res.status(403).json({ error: "join the channel to participate" });
  }
  if (!canPostToChannel(channel, req.user._id)) {
    return res.status(403).json({ error: "only channel managers can post in this read-only channel" });
  }
  if (req.body?.parentId != null && !isValidObjectId(req.body.parentId)) return res.status(400).json({ error: "invalid parent message" });
  const parentId = req.body?.parentId || null;
  if (req.body?.broadcastToChannel === true && !parentId) return res.status(400).json({ error: "a channel reply must belong to a thread" });
  if (req.body?.broadcastToChannel === true) {
    const parent = await Message.findOne({ _id: parentId, channel: channel._id, parentId: null }, { _id: 1 }).lean();
    if (!parent) return res.status(404).json({ error: "thread not found" });
  }

  const idempotencyKey = String(req.header("Idempotency-Key") || req.body?.idempotencyKey || "").trim();
  const authorId = questionnaire ? (await ensureActionBot())._id : req.user._id;
  const result = await sendMessage({
    channel,
    authorId,
    body: text,
    parentId,
    broadcastToChannel: req.body?.broadcastToChannel,
    attachments: files,
    survey,
    retro,
    card,
    actions,
    questionnaire,
    idempotencyKey: idempotencyKey || null,
  });
  res.status(result.idempotent ? 200 : 201).json(result);
});

// POST /api/channels/:id/messages/:messageId/questionnaire-submit
channelsRouter.post("/:id/messages/:messageId/questionnaire-submit", async (req, res) => {
  const { id, messageId } = req.params;
  if (!isValidObjectId(id) || !isValidObjectId(messageId)) return res.status(404).json({ error: "questionnaire not found" });
  const [channel, user] = await Promise.all([Channel.findById(id), User.findById(req.user._id)]);
  if (!channel || channel.isArchived || !canParticipateInChannel(channel, req.user._id)) return res.status(404).json({ error: "questionnaire not found" });
  const message = await Message.findOne({ _id: messageId, channel: id, questionnaire: { $ne: null } });
  if (!message?.questionnaire) return res.status(404).json({ error: "questionnaire not found" });
  const priorSubmission = (message.questionnaire.submissions || []).find((submission) => submission.userId.equals(user._id));
  if (priorSubmission) {
    await postQuestionnaireReply(channel, message, priorSubmission);
    return res.status(409).json({ error: "you have already submitted answers", questionnaire: message.toPublicJSON().questionnaire });
  }
  const answers = sanitizeQuestionnaireAnswers(message.questionnaire, req.body?.answers);
  if (!answers) return res.status(400).json({ error: "answer every question with a valid option or custom answer" });
  const submission = { userId: user._id, displayName: user.displayName, username: user.username, submittedAt: new Date(), answers };
  const updated = await Message.findOneAndUpdate(
    { _id: message._id, channel: channel._id, "questionnaire.submissions.userId": { $ne: user._id } },
    { $push: { "questionnaire.submissions": submission } },
    { new: true },
  );
  if (!updated) return res.status(409).json({ error: "you have already submitted answers" });
  const payload = updated.toPublicJSON();
  emitToChannel(String(channel._id), "message:update", { id: payload.id, channelId: payload.channelId, parentId: payload.parentId, questionnaire: payload.questionnaire });
  dispatchQuestionnaireWebhook(updated, channel, submission);
  await postQuestionnaireReply(channel, updated, submission);
  res.json({ questionnaire: payload.questionnaire });
});

async function postQuestionnaireReply(channel, message, submission) {
  const bot = await ensureActionBot();
  const lines = submission.answers.map((answer) => {
    const question = message.questionnaire.questions.find((item) => item.id === answer.questionId);
    const selected = answer.optionIds.map((optionId) => question?.options.find((option) => option.id === optionId)?.label).filter(Boolean);
    if (answer.customAnswer) selected.push(answer.customAnswer);
    return `• *${question?.prompt || "Answer"}*\n  ${selected.join(", ")}`;
  });
  await sendMessage({
    channel,
    authorId: bot._id,
    body: `*Questionnaire response from ${submission.displayName || submission.username}*\n\n${lines.join("\n\n")}`,
    parentId: message._id,
    idempotencyKey: `questionnaire-${message._id}-${submission.userId}`,
  });
}

// POST /api/channels/:id/messages/:messageId/actions/:actionId/respond
channelsRouter.post("/:id/messages/:messageId/actions/:actionId/respond", async (req, res) => {
  const { id, messageId, actionId } = req.params;
  if (!isValidObjectId(id) || !isValidObjectId(messageId)) return res.status(404).json({ error: "action not found" });
  const [channel, user] = await Promise.all([Channel.findById(id), User.findById(req.user._id)]);
  if (!channel || channel.isArchived || !canParticipateInChannel(channel, req.user._id)) return res.status(404).json({ error: "action not found" });
  const message = await Message.findOne({ _id: messageId, channel: id, "actions.items.id": actionId });
  if (!message?.actions) return res.status(404).json({ error: "action not found" });
  const action = message.actions.items.find((item) => item.id === actionId);
  if (action?.response) return res.status(409).json({ error: "this action has already been answered", action: message.toPublicJSON().actions });
  const decision = req.body?.decision;
  if (decision !== "approved" && decision !== "declined") return res.status(400).json({ error: "decision must be approved or declined" });
  const respondedAt = new Date();
  const response = { value: decision, label: decision === "approved" ? "Approved" : "Declined", userId: user._id, displayName: user.displayName, username: user.username, respondedAt };
  const updated = await Message.findOneAndUpdate(
    { _id: message._id, channel: channel._id, "actions.items": { $elemMatch: { id: actionId, response: null } } },
    { $set: { "actions.items.$.response": response } },
    { new: true },
  );
  if (!updated) return res.status(409).json({ error: "this action has already been answered" });
  const changedAction = updated.actions.items.find((item) => item.id === actionId);
  const payload = updated.toPublicJSON();
  emitToChannel(String(channel._id), "message:update", { id: payload.id, channelId: payload.channelId, parentId: payload.parentId, actions: payload.actions });
  dispatchActionWebhook(updated, channel, changedAction, changedAction.response);
  res.json({ actions: payload.actions });
});

// PATCH /api/channels/:id/messages/:messageId — edit an authored message.
channelsRouter.patch("/:id/messages/:messageId", async (req, res) => {
  const { id, messageId } = req.params;
  if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(messageId)) {
    return res.status(404).json({ error: "message not found" });
  }
  const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
  const attachmentError = attachmentLimitError(req.body?.attachments);
  if (attachmentError) return res.status(400).json({ error: attachmentError });
  const attachments = req.body?.attachments === undefined
    ? undefined
    : sanitizeAttachments(req.body.attachments);
  if ((!body && (!attachments || attachments.length === 0)) || body.length > 4000) {
    return res.status(400).json({ error: "message needs text or an attachment and text must be at most 4000 characters" });
  }

  const [channel, message] = await Promise.all([
    Channel.findById(id),
    Message.findOne({ _id: messageId, channel: id }),
  ]);
  if (!channel || !message || channel.isArchived) return res.status(404).json({ error: "message not found" });
  if (!canParticipateInChannel(channel, req.user._id)) return res.status(403).json({ error: "access denied" });
  if (message.kind === "system" || message.forwardedFrom) {
    return res.status(400).json({ error: "this message cannot be edited" });
  }
  if (!message.author.equals(req.user._id)) return res.status(403).json({ error: "you can only edit your own messages" });
  if (!canPostToChannel(channel, req.user._id)) {
    return res.status(403).json({ error: "only channel managers can edit messages in this read-only channel" });
  }

  const result = await editMessage({ channel, message, userId: req.user._id, body, attachments });
  res.json({ message: result.message.toPublicJSON() });
});

// POST /api/channels/:channelId/messages/:messageId/survey-vote — replace the
// caller's survey selection. An empty optionIds array clears their vote.
channelsRouter.post("/:id/messages/:messageId/survey-vote", async (req, res) => {
  if (!isValidObjectId(req.params.id) || !isValidObjectId(req.params.messageId)) {
    return res.status(404).json({ error: "survey not found" });
  }
  const channel = await Channel.findById(req.params.id);
  const message = await Message.findById(req.params.messageId);
  if (!channel || !message || String(message.channel) !== String(channel._id) || !message.survey) {
    return res.status(404).json({ error: "survey not found" });
  }
  if (!canParticipateInChannel(channel, req.user._id)) {
    return res.status(403).json({ error: "access denied" });
  }
  try {
    const result = await voteInSurvey({ channel, message, userId: req.user._id, optionIds: req.body?.optionIds });
    res.json({ survey: result.survey });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// POST /api/channels/:channelId/messages/:messageId/reactions — toggle the
// caller's reaction for an emoji. The response contains the complete reaction
// summary so REST clients and realtime clients can apply the same shape.
channelsRouter.post(["/:id/messages/:messageId/reactions", "/:id/messages/:messageId/reaction"], async (req, res) => {
  const { id, messageId } = req.params;
  if (!isValidObjectId(id) || !isValidObjectId(messageId)) {
    return res.status(404).json({ error: "message not found" });
  }

  const emoji = typeof req.body?.emoji === "string" ? req.body.emoji.trim() : "";
  if (!emoji) return res.status(400).json({ error: "emoji is required" });
  if (emoji.length > 64) return res.status(400).json({ error: "emoji must be 64 characters or fewer" });
  if (Object.prototype.hasOwnProperty.call(req.body || {}, "present") && typeof req.body.present !== "boolean") {
    return res.status(400).json({ error: "present must be a boolean" });
  }

  // Native Unicode emoji are self-contained. A shortcode, however, must
  // resolve to a workspace custom emoji (or one of Echo's built-in Git
  // emoji), otherwise clients would persist a reaction that renders as plain
  // text and cannot be displayed consistently.
  const shortcode = /^:([a-z0-9_-]{2,32}):$/i.exec(emoji);
  if (shortcode) {
    const builtIn = new Set([
      "git", "git-branch", "git-commit", "git-merge", "git-pull-request",
      "git-pull-request-closed", "merged", "github",
    ]);
    const custom = await CustomEmoji.exists({ name: shortcode[1].toLowerCase() });
    if (!custom && !builtIn.has(shortcode[1].toLowerCase())) {
      return res.status(404).json({ error: `custom emoji :${shortcode[1]}: not found` });
    }
  }

  const channel = await Channel.findById(id);
  const message = await Message.findOne({ _id: messageId, channel: id });
  if (!channel || channel.isArchived || !message) {
    return res.status(404).json({ error: "message not found" });
  }
  if (!canParticipateInChannel(channel, req.user._id)) {
    return res.status(403).json({ error: "access denied" });
  }

  const userId = req.user._id;
  const result = await reactToMessage({
    channel,
    message,
    userId,
    emoji,
    present: Object.prototype.hasOwnProperty.call(req.body || {}, "present") ? req.body.present : undefined,
  });
  res.json({ messageId: result.message._id.toString(), reactions: result.reactions, added: result.added, present: result.present, changed: result.changed });
});
