import { Router } from "express";
import { Reminder } from "../models/Reminder.js";
import { Message } from "../models/Message.js";
import { Channel } from "../models/Channel.js";
import { User } from "../models/User.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { isValidObjectId } from "../lib/objectId.js";
import { emitToUser } from "../realtime.js";

export const remindersRouter = Router();
remindersRouter.use(requireAuth);

function accessible(channel, userId) {
  return channel && (channel.type === "public" || channel.members.some(member => member.equals(userId)));
}
export function futureReminderTime(value, now = Date.now()) {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.getTime() > now ? date : null;
}
function changed(userId) { emitToUser(userId.toString(), "reminders:changed", {}); }

// No message snapshots: recheck access and read current content on every fetch.
remindersRouter.get("/", async (req, res) => {
  const docs = await Reminder.find({ user: req.user._id }).sort({ dueAt: 1 });
  if (!docs.length) return res.json({ items: [], now: new Date().toISOString() });
  const messages = await Message.find({ _id: { $in: docs.map(doc => doc.message) } }).populate("author");
  const channels = await Channel.find({ _id: { $in: messages.map(message => message.channel) } });
  const channelMap = new Map(channels.map(channel => [channel.id, channel]));
  const messageMap = new Map(messages.map(message => [message.id, message]));
  const dmUsers = await User.find({ _id: { $in: channels.filter(channel => channel.type === "dm").flatMap(channel => channel.members) } });
  const names = new Map(dmUsers.map(user => [user.id, user.displayName]));
  const items = docs.map(doc => {
    const message = messageMap.get(doc.message.toString());
    const channel = message && channelMap.get(message.channel.toString());
    const visible = accessible(channel, req.user._id);
    return {
      id: doc.id, dueAt: doc.dueAt, notifiedAt: doc.notifiedAt,
      message: visible ? {
        ...message.toPublicJSON(),
        channelType: channel.type,
        channelName: channel.type === "dm"
          ? channel.members.filter(member => !member.equals(req.user._id)).map(member => names.get(member.toString()) || "Deleted user").join(", ") || req.user.displayName
          : channel.name,
        threadId: message.parentId?.toString() || null,
      } : null,
    };
  });
  res.json({ items, now: new Date().toISOString() });
});

remindersRouter.post("/", async (req, res) => {
  const { messageId, dueAt } = req.body || {};
  const when = futureReminderTime(dueAt);
  if (!isValidObjectId(messageId) || !when) return res.status(400).json({ error: "A message and a future reminder time are required" });
  const message = await Message.findById(messageId);
  const channel = message && await Channel.findById(message.channel);
  if (!accessible(channel, req.user._id)) return res.status(404).json({ error: "Message unavailable" });
  // One active reminder per message. Setting another time reschedules it.
  const filter = { user: req.user._id, message: message._id };
  let doc;
  try {
    doc = await Reminder.findOneAndUpdate(filter, { $set: { dueAt: when, notifiedAt: null, notificationClaimId: null } }, { upsert: true, new: true, runValidators: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    doc = await Reminder.findOneAndUpdate(filter, { $set: { dueAt: when, notifiedAt: null, notificationClaimId: null } }, { new: true });
  }
  changed(req.user._id);
  res.status(201).json({ reminder: { id: doc.id, dueAt: doc.dueAt } });
});

remindersRouter.patch("/:id", async (req, res) => {
  if (!isValidObjectId(req.params.id)) return res.status(404).json({ error: "Reminder not found" });
  const when = futureReminderTime(req.body?.dueAt);
  if (!when) return res.status(400).json({ error: "Choose a future reminder time" });
  const doc = await Reminder.findOneAndUpdate({ _id: req.params.id, user: req.user._id }, { $set: { dueAt: when, notifiedAt: null, notificationClaimId: null } }, { new: true });
  if (!doc) return res.status(404).json({ error: "Reminder not found" });
  changed(req.user._id);
  res.json({ ok: true });
});

// Atomically claim an alert across tabs, devices, and server replicas. Due
// reminders remain in the list even after their notification is dismissed.
remindersRouter.post("/:id/notify", async (req, res) => {
  if (!isValidObjectId(req.params.id)) return res.status(404).json({ error: "Reminder not found" });
  const expected = typeof req.body?.dueAt === "string" ? new Date(req.body.dueAt) : null;
  if (!expected || !Number.isFinite(expected.getTime())) return res.status(400).json({ error: "Invalid reminder time" });
  const claimId = req.body?.claimId;
  if (claimId !== undefined && (typeof claimId !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(claimId))) {
    return res.status(400).json({ error: "Invalid notification claim" });
  }
  // A retry with the same delivery key recovers a response lost after commit.
  // Different tabs use different keys, so only one can claim the schedule.
  const doc = await Reminder.findOneAndUpdate({
    _id: req.params.id, user: req.user._id, dueAt: { $eq: expected, $lte: new Date() },
    ...(claimId ? { $or: [{ notifiedAt: null }, { notificationClaimId: claimId }] } : { notifiedAt: null }),
  }, { $set: { notifiedAt: new Date(), notificationClaimId: claimId || null } }, { new: true });
  res.json({ claimed: !!doc });
});

remindersRouter.delete("/:id", async (req, res) => {
  if (!isValidObjectId(req.params.id)) return res.status(404).json({ error: "Reminder not found" });
  const dueAt = req.body?.dueAt;
  const expected = dueAt === undefined ? null : new Date(typeof dueAt === "string" ? dueAt : "");
  if (expected && !Number.isFinite(expected.getTime())) return res.status(400).json({ error: "Invalid reminder time" });
  const owner = { _id: req.params.id, user: req.user._id };
  const doc = await Reminder.findOneAndDelete({ ...owner, ...(expected ? { dueAt: expected } : {}) });
  if (!doc) {
    if (expected && await Reminder.exists(owner)) return res.status(409).json({ error: "This reminder was rescheduled. Your newer reminder has been kept." });
    return res.status(404).json({ error: "Reminder not found" });
  }
  changed(req.user._id);
  res.json({ ok: true });
});
