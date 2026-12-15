import { Router } from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import mongoose from "mongoose";
import { User } from "../models/User.js";
import { Message } from "../models/Message.js";
import { Channel } from "../models/Channel.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { sendMessage } from "../services/messageService.js";
import { emitToChannel, emitAll } from "../realtime.js";
import { listDirectoryUsers } from "../services/userDirectoryService.js";
import { parsePage } from "../lib/page.js";
import { activeConnections, httpRequests, processUptime, socketErrors } from "../metrics.js";

export const adminRouter = Router();
adminRouter.use(requireAuth, requireAdmin);

adminRouter.get("/analytics", async (req, res) => {
  const daysText = String(req.query.days ?? "30");
  if (!["7", "30", "90"].includes(daysText)) return res.status(400).json({ error: "days must be 7, 30, or 90" });
  const days = Number(daysText);
  const now = new Date();
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - days + 1);
  const previousEnd = new Date(start.getTime() - 1);
  const previousStart = new Date(start);
  previousStart.setUTCDate(previousStart.getUTCDate() - days);
  const messageFilter = { kind: { $ne: "system" } };
  const periodFilter = { ...messageFilter, createdAt: { $gte: start, $lte: now } };
  const excludedUsers = await User.find({ $or: [{ isAdmin: true }, { username: "system" }] }).distinct("_id");
  const [allTimeMessages, periodMessages, previousPeriodMessages, activeUsers, activeChannels, newUsers, newChannels, daily, topChannels, uptime, connections, httpMetric, socketMetric] = await Promise.all([
    Message.countDocuments(messageFilter),
    Message.countDocuments(periodFilter),
    Message.countDocuments({ ...messageFilter, createdAt: { $gte: previousStart, $lte: previousEnd } }),
    Message.distinct("author", { ...periodFilter, author: { $nin: excludedUsers } }),
    Message.aggregate([
      { $match: periodFilter }, { $group: { _id: "$channel" } },
      { $lookup: { from: Channel.collection.name, localField: "_id", foreignField: "_id", as: "channel" } },
      { $unwind: "$channel" }, { $match: { "channel.type": { $in: ["public", "private"] }, "channel.isArchived": { $ne: true } } }, { $count: "count" },
    ]),
    User.countDocuments({ username: { $ne: "system" }, isAdmin: { $ne: true }, createdAt: { $gte: start, $lte: now } }),
    Channel.countDocuments({ type: { $in: ["public", "private"] }, isArchived: { $ne: true }, createdAt: { $gte: start, $lte: now } }),
    Message.aggregate([
      { $match: periodFilter },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "UTC" } }, messages: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
    Message.aggregate([
      { $match: periodFilter }, { $group: { _id: "$channel", messages: { $sum: 1 } } },
      { $lookup: { from: Channel.collection.name, localField: "_id", foreignField: "_id", as: "channel" } },
      { $unwind: "$channel" }, { $match: { "channel.type": { $in: ["public", "private"] }, "channel.isArchived": { $ne: true } } },
      { $sort: { messages: -1, "channel.name": 1 } }, { $limit: 8 },
      { $project: { _id: 0, id: { $toString: "$channel._id" }, name: "$channel.name", type: "$channel.type", messages: 1, members: { $size: "$channel.members" } } },
    ]),
    processUptime.get(), activeConnections.get(), httpRequests.get(), socketErrors.get(),
  ]);
  const counts = new Map(daily.map((row) => [row._id, row.messages]));
  const series = Array.from({ length: days }, (_, index) => {
    const date = new Date(start);
    date.setUTCDate(start.getUTCDate() + index);
    const key = date.toISOString().slice(0, 10);
    return { date: key, messages: counts.get(key) || 0 };
  });
  res.json({
    generatedAt: now.toISOString(), periodDays: days,
    summary: { allTimeMessages, periodMessages, previousPeriodMessages, activeUsers: activeUsers.length, activeChannels: activeChannels[0]?.count || 0, newUsers, newChannels },
    daily: series, topChannels,
    health: {
      database: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
      uptimeSeconds: Math.round(uptime.values?.[0]?.value || 0),
      activeConnections: Math.round(connections.values?.[0]?.value || 0),
      http5xxSinceStart: (httpMetric.values || []).reduce((sum, metric) => sum + (Number(metric.labels?.status_code) >= 500 ? metric.value : 0), 0),
      socketErrorsSinceStart: (socketMetric.values || []).reduce((sum, metric) => sum + metric.value, 0),
    },
  });
});

// Admin management must find hidden accounts and users beyond the client's
// initial directory page. Ordinary discovery searches still exclude hidden users.
adminRouter.get("/users", async (req, res) => {
  const page = parsePage(req.query.page);
  if (page === null) return res.status(400).json({ error: "page must be between 0 and 10000" });
  const limitText = String(req.query.limit ?? "100");
  if (!/^\d+$/.test(limitText)) return res.status(400).json({ error: "limit must be a positive integer" });
  const limit = Math.max(1, Math.min(Number(limitText) || 100, 200));
  const query = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
  const docs = await listDirectoryUsers({ skip: page * limit, limit: limit + 1, query, includeHidden: true });
  res.json({ users: docs.slice(0, limit).map((user) => user.toPublicJSON()), page, limit, hasMore: docs.length > limit });
});

// PATCH /api/admin/users/:id/deprecated
adminRouter.patch("/users/:id/deprecated", async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) return res.status(404).json({ error: "user not found" });
  const target = await User.findById(id);
  if (!target || target.username === "system") return res.status(404).json({ error: "user not found" });
  if (target.isAdmin) return res.status(403).json({ error: "admin users cannot be deprecated" });
  if (typeof req.body?.deprecated !== "boolean") return res.status(400).json({ error: "deprecated must be a boolean" });
  target.deprecated = req.body.deprecated;
  await target.save();
  const user = target.toPublicJSON();
  emitAll("user:update", { user });
  res.json({ user });
});

// Visibility is independent of archival and does not affect account access.
adminRouter.patch("/users/:id/hidden", async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) return res.status(404).json({ error: "user not found" });
  if (typeof req.body?.hidden !== "boolean") return res.status(400).json({ error: "hidden must be a boolean" });
  const target = await User.findById(id);
  if (!target || target.username === "system") return res.status(404).json({ error: "user not found" });
  if (target.isAdmin) return res.status(403).json({ error: "admin users cannot be hidden" });
  target.hidden = req.body.hidden;
  await target.save();
  const user = target.toPublicJSON();
  emitAll("user:update", { user });
  res.json({ user });
});

// A readable random one-time password (no easily-confused characters).
function generateOtp(len = 12) {
  const chars = "abcdefghijkmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(len);
  let out = "";
  for (let i = 0; i < len; i++) out += chars[bytes[i] % chars.length];
  return out;
}

async function issueOneTimePassword(target) {
  const tempPassword = generateOtp();
  target.passwordHash = await bcrypt.hash(tempPassword, 10);
  target.echoPasswordEnabled = true;
  target.mustResetPassword = true;
  target.otpExpiresAt = new Date(Date.now() + 60 * 60 * 1000);
  target.tokenVersion = (target.tokenVersion ?? 0) + 1;
  await target.save();
  return tempPassword;
}

// POST /api/admin/users/:id/reset-password
// Issues a one-time password for a user who's locked out: the admin shares it,
// the user logs in with it, and is then forced to set their own new password.
// The admin never sets (or learns) the user's real password.
adminRouter.post("/users/:id/reset-password", async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    return res.status(404).json({ error: "user not found" });
  }
  const target = await User.findById(id);
  if (!target || target.username === "system") {
    return res.status(404).json({ error: "user not found" });
  }
  if (target.isAdmin) {
    return res.status(403).json({ error: "admin passwords cannot be reset with a one-time password" });
  }
  const tempPassword = await issueOneTimePassword(target);
  console.info(`[admin] password reset issued for user ${target._id} by admin ${req.user._id}`);
  res.json({ ok: true, tempPassword, user: target.toPublicJSON() });
});

// POST /api/admin/password-help/:messageId/issue
// Fulfil a structured request from Echo's admin DM. The target comes from the
// server-authored message, and the generated OTP is posted back into that DM.
adminRouter.post("/password-help/:messageId/issue", async (req, res) => {
  const { messageId } = req.params;
  if (!mongoose.isValidObjectId(messageId)) {
    return res.status(404).json({ error: "password-help request not found" });
  }

  const requestMessage = await Message.findById(messageId);
  if (!requestMessage?.passwordHelpRequest) {
    return res.status(404).json({ error: "password-help request not found" });
  }
  const channel = await Channel.findById(requestMessage.channel);
  if (
    !channel ||
    channel.type !== "dm" ||
    !channel.members.some((memberId) => memberId.equals(req.user._id))
  ) {
    return res.status(403).json({ error: "access denied" });
  }

  const claimed = await Message.findOneAndUpdate(
    { _id: requestMessage._id, "passwordHelpRequest.status": "pending" },
    { $set: { "passwordHelpRequest.status": "issuing" } },
    { new: true }
  );
  if (!claimed) {
    return res.status(409).json({ error: "This password-help request has already been handled." });
  }

  try {
    const target = await User.findById(claimed.passwordHelpRequest.user);
    if (!target || target.username === "system" || target.isAdmin) {
      throw Object.assign(new Error("This account cannot use a one-time password."), { status: 400 });
    }

    const tempPassword = await issueOneTimePassword(target);
    const { message: reply } = await sendMessage({
      channel,
      authorId: req.user._id,
      body:
        `One-time password for @${target.username}: **${tempPassword}**\n\n` +
        `It expires in 1 hour. Share it securely; the user will be required to choose a new password after signing in.`,
    });

    claimed.passwordHelpRequest.status = "issued";
    claimed.passwordHelpRequest.issuedAt = new Date();
    claimed.passwordHelpRequest.issuedBy = req.user._id;
    await claimed.save();
    const updatedRequest = claimed.toPublicJSON();
    emitToChannel(channel._id.toString(), "message:update", {
      id: updatedRequest.id,
      channelId: updatedRequest.channelId,
      parentId: updatedRequest.parentId,
      passwordHelpRequest: updatedRequest.passwordHelpRequest,
    });

    console.info(`[admin] password-help request ${claimed._id} fulfilled for user ${target._id} by admin ${req.user._id}`);
    return res.json({ ok: true, request: updatedRequest.passwordHelpRequest, reply });
  } catch (error) {
    await Message.updateOne(
      { _id: claimed._id, "passwordHelpRequest.status": "issuing" },
      { $set: { "passwordHelpRequest.status": "pending" } }
    ).catch(() => {});
    throw error;
  }
});
