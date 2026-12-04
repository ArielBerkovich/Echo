import mongoose from "mongoose";
import { Router } from "express";
import { z } from "zod";
import { CalendarMeeting } from "../models/CalendarMeeting.js";
import { CalendarNotice } from "../models/CalendarNotice.js";
import { parseCalendarDay } from "../lib/annualCelebration.js";
import { calendarDayDifference, calendarZone, instantForWallTime, repeatDates, shiftCalendarDay, wallTime } from "../lib/calendarRecurrence.js";
import { WorkspaceSettings } from "../models/WorkspaceSettings.js";
import { User } from "../models/User.js";
import { emitAll, emitToUser } from "../realtime.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { listCalendarCelebrations } from "../services/celebrationService.js";

export const calendarRouter = Router();

calendarRouter.get("/", requireAuth, async (req, res) => {
  const { month } = req.query;
  if (typeof month !== "string" || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) {
    return res.status(400).json({ error: "A calendar month in YYYY-MM format is required" });
  }

  const events = await listCalendarCelebrations(month);
  res.set("Cache-Control", "private, no-store");
  res.json({ events });
});

const userId = z.string().regex(/^[a-f0-9]{24}$/);
const instant = z.iso.datetime().transform(value => new Date(value));
const range = z.object({ start: instant, end: instant }).refine(
  ({ start, end }) => end > start && end.getTime() - start.getTime() <= 45 * 86_400_000,
);
const meetingInput = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(4000),
  startsAt: instant,
  endsAt: instant,
  guestIds: z.array(userId).max(50),
  visibility: z.enum(["private", "workspace"]).optional(),
  kind: z.enum(["event", "outOfOffice", "focus"]).optional(),
  room: z.string().trim().max(120).optional(),
  allDayStart: z.iso.date().nullable().optional(),
  allDayEnd: z.iso.date().nullable().optional(),
  timeZone: z.string().max(80).optional(),

});
const frequency = z.enum(["daily", "weekdays", "weekly", "monthly"]);
const repeatInput = z.object({
  frequency, count: z.number().int().min(2).max(52).optional(), endOn: z.iso.date().optional(),
}).refine(input => (input.count !== undefined) !== (input.endOn !== undefined) &&
  (input.frequency !== "monthly" || input.count === undefined || input.count <= 24));
const createInput = meetingInput.extend({ repeat: repeatInput.optional() });
const scope = z.enum(["occurrence", "following", "series"]).default("occurrence");
const revision = z.number().int().nonnegative();
const updateInput = meetingInput.extend({ revision, scope });
const rescheduleInput = z.object({ revision, startsAt: instant, endsAt: instant, restoreException: z.boolean().optional() })
  .refine(input => input.endsAt > input.startsAt);
const responses = z.enum(["accepted", "tentative", "declined"]);
const directoryFilter = {
  username: { $nin: ["system", "azure", "azure-bot"] },
  deprecated: { $ne: true },
  hidden: { $ne: true },
};
const calendarLookupFilter = { username: { $nin: ["system", "azure", "azure-bot"] } };

const displayDaysInput = z.object({ firstDay: z.iso.date(), endDay: z.iso.date() })
  .refine(({ firstDay, endDay }) => {
    const days = calendarDayDifference(endDay, firstDay);
    return days > 0 && days <= 45;
  });

function overlap(start: Date, end: Date) {
  return { startsAt: { $lt: end }, endsAt: { $gt: start } };
}

const busyGuestStatuses = ["accepted", "tentative"];
const reminderGuestStatuses = ["pending", ...busyGuestStatuses];

function participation(id, busyOnly = false) {
  return [
    { organizer: id },
    busyOnly
      ? { guests: { $elemMatch: { user: id, status: { $in: busyGuestStatuses } } } }
      : { "guests.user": id },
  ];
}

function appendBusyBlock(blocks, meeting, start: Date, end: Date) {
  const from = Math.max(start.getTime(), meeting.startsAt.getTime());
  const to = Math.min(end.getTime(), meeting.endsAt.getTime());
  const last = blocks.at(-1);
  if (last && last.end >= from) last.end = Math.max(last.end, to);
  else blocks.push({ start: from, end: to });
}

function serializeBusyBlocks(blocks) {
  return blocks.map(block => ({ start: new Date(block.start), end: new Date(block.end) }));
}

function canSeePrivateDetails(meeting, viewer: string) {
  return String(meeting.organizer) === viewer || meeting.guests.some(guest => String(guest.user) === viewer);
}

function serialize(meeting, includeGuests = true) {
  return {
    id: String(meeting._id),
    organizerId: String(meeting.organizer),
    title: meeting.title,
    visibility: meeting.visibility ?? "private",
    description: meeting.description,
    kind: meeting.kind ?? "event",
    room: meeting.room ?? "",
    allDayStart: meeting.allDayStart ?? null,
    allDayEnd: meeting.allDayEnd ?? null,
    timeZone: meeting.timeZone ?? null,
    seriesId: meeting.seriesId ? String(meeting.seriesId) : null,
    frequency: meeting.frequency ?? null,
    seriesException: Boolean(meeting.seriesException),
    startsAt: meeting.startsAt,
    endsAt: meeting.endsAt,
    revision: meeting.revision,
    guests: includeGuests ? meeting.guests.map(guest => ({ userId: String(guest.user), status: guest.status })) : [],
  };
}

function notifyParticipants(meeting, previousGuests = []) {
  const recipients = new Set([String(meeting.organizer), ...[...meeting.guests, ...previousGuests].map(guest => String(guest.user))]);
  for (const id of recipients) emitToUser(id, "calendar:changed", {});
}

function notify(meeting, previousGuests = [], previousVisibility = "private") {
  if (meeting.visibility === "workspace" || previousVisibility === "workspace") emitAll("calendar:changed", {});
  else notifyParticipants(meeting, previousGuests);
}

async function readMeetingInput(input, organizerId: string, previous = null, session = null) {
  if (!input.success) return null;
  const { guestIds, revision, scope, repeat, ...fields } = input.data;
  const kind = fields.kind ?? previous?.kind ?? "event";
  const zone = calendarZone(fields.timeZone ?? previous?.timeZone ?? "UTC");
  if (!zone) return null;
  const allDayStart = fields.allDayStart !== undefined ? fields.allDayStart : previous?.allDayStart;
  const allDayEnd = fields.allDayEnd !== undefined ? fields.allDayEnd : previous?.allDayEnd;
  if (allDayStart || allDayEnd) {
    const firstDay = parseCalendarDay(allDayStart);
    const lastDay = parseCalendarDay(allDayEnd);
    if (!firstDay || !lastDay || lastDay <= firstDay) return null;
    fields.startsAt = instantForWallTime(firstDay.getTime(), zone);
    fields.endsAt = instantForWallTime(lastDay.getTime(), zone);
  }
  if (fields.endsAt <= fields.startsAt) return null;
  const ids = kind === "event" ? [...new Set<string>(guestIds)].filter(id => id !== organizerId) : [];
  const existing = new Map((previous?.guests ?? []).map(guest => [String(guest.user), guest.status]));
  const added = ids.filter(id => !existing.has(id));
  if (added.length && await User.countDocuments({ ...directoryFilter, _id: { $in: added } }).session(session) !== added.length) return null;
  return {
    ...fields, kind, timeZone: zone.resolvedOptions().timeZone,
    visibility: kind === "event" ? fields.visibility ?? previous?.visibility ?? "private" : "private",
    room: kind === "event" ? fields.room ?? previous?.room ?? "" : "",
    allDayStart: allDayStart || null, allDayEnd: allDayEnd || null,
    guests: ids.map(user => ({ user, status: existing.get(user) ?? "pending" })),
  };
}

async function writeNotice(meeting, recipients, kind, session) {
  const ids = [...new Set(recipients.map(String))];
  if (!ids.length) return;
  await CalendarNotice.create([{
    recipients: ids, title: meeting.title, startsAt: meeting.startsAt, endsAt: meeting.endsAt, allDayStart: meeting.allDayStart,
    meeting: kind === "updated" ? meeting._id : null, kind,
  }], { session });
}

function guestIds(meeting) {
  return meeting.guests.map(guest => String(guest.user));
}

async function writeFormerGuestNotices(members, first, kind, excluded, session) {
  const seen = new Set(excluded);
  for (const member of [first, ...members.filter(member => !member._id.equals(first._id))]) {
    const recipients = guestIds(member).filter(id => !seen.has(id));
    recipients.forEach(id => seen.add(id));
    await writeNotice(member, recipients, kind, session);
  }
}

function seriesScopeFilter(meeting, targetScope) {
  if (!meeting.seriesId || targetScope === "occurrence") return { _id: meeting._id };
  // Series rows are inserted in occurrence order. The original IDs preserve
  // that order even after an exception has been moved to another date.
  return {
    seriesId: meeting.seriesId,
    ...(targetScope === "following" ? { _id: { $gte: meeting._id } } : {}),
  };
}

function seriesFields(meeting, selected, fields) {
  const zone = calendarZone(fields.timeZone);
  const oldZone = calendarZone(selected.timeZone ?? fields.timeZone);
  const oldDay = new Date(wallTime(selected.startsAt, oldZone)).toISOString().slice(0, 10);
  const newStartWall = wallTime(fields.startsAt, zone);
  const newEndWall = wallTime(fields.endsAt, zone);
  const templateDay = new Date(wallTime(meeting.startsAt, oldZone)).toISOString().slice(0, 10);
  const offset = calendarDayDifference(templateDay, oldDay);
  const shift = offset * 86_400_000;
  const unchangedTimes = fields.startsAt.getTime() === selected.startsAt.getTime() &&
    fields.endsAt.getTime() === selected.endsAt.getTime() && zone.resolvedOptions().timeZone === oldZone.resolvedOptions().timeZone;
  const startsAt = unchangedTimes ? meeting.startsAt : instantForWallTime(newStartWall + shift, zone);
  const endsAt = unchangedTimes ? meeting.endsAt : instantForWallTime(newEndWall + shift, zone);
  const existing = new Map(meeting.guests.map(guest => [String(guest.user), guest.status]));
  return {
    ...fields,
    startsAt,
    endsAt: endsAt > startsAt ? endsAt : new Date(startsAt.getTime() + fields.endsAt.getTime() - fields.startsAt.getTime()),
    allDayStart: fields.allDayStart ? shiftCalendarDay(fields.allDayStart, offset) : null,
    allDayEnd: fields.allDayEnd ? shiftCalendarDay(fields.allDayEnd, offset) : null,
    guests: fields.guests.map(guest => ({ user: guest.user, status: existing.get(guest.user) ?? "pending" })),
  };
}

calendarRouter.use(requireAuth, (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

calendarRouter.get("/meetings", async (req, res) => {
  const input = range.safeParse(req.query);
  if (!input.success) return res.status(400).json({ error: "Invalid calendar range" });
  const person = userId.optional().safeParse(req.query.person);
  if (!person.success) return res.status(400).json({ error: "Invalid calendar member" });
  const viewer = String(req.user._id);
  const other = person.data && person.data !== viewer ? person.data : null;
  if (other && !await User.exists({ ...calendarLookupFilter, _id: other })) {
    return res.status(404).json({ error: "Calendar member not found" });
  }

  const { start, end } = input.data;
  const hasDisplayDays = req.query.firstDay !== undefined || req.query.endDay !== undefined;
  const displayDays = displayDaysInput.safeParse(req.query);
  if (hasDisplayDays && !displayDays.success) return res.status(400).json({ error: "Invalid calendar dates" });
  const overlaps = {
    $or: [
      overlap(start, end),
      ...(displayDays.success ? [{
        allDayStart: { $lt: displayDays.data.endDay, $type: "string" },
        allDayEnd: { $gt: displayDays.data.firstDay },
      }] : []),
    ],
  };
  const meetings = await CalendarMeeting.find({
    $and: [
      overlaps,
      { $or: [{ visibility: "workspace" }, ...participation(other || req.user._id, Boolean(other))] },
    ],
  }).sort({ startsAt: 1, _id: 1 }).lean();

  const visible = [];
  const busy = [];
  for (const meeting of meetings) {
    const participant = canSeePrivateDetails(meeting, viewer);
    if (participant || meeting.visibility === "workspace") {
      if (meeting.allDayStart && displayDays.success &&
        (meeting.allDayStart >= displayDays.data.endDay || meeting.allDayEnd <= displayDays.data.firstDay)) continue;
      visible.push(serialize(meeting, participant));
    } else if (meeting.startsAt < end && meeting.endsAt > start) appendBusyBlock(busy, meeting, start, end);
  }
  res.json({ meetings: visible, busy: serializeBusyBlocks(busy) });
});

calendarRouter.get("/reminders", async (req, res) => {
  if (!req.user.calendarReminders) return res.json({ events: [] });
  const now = new Date();
  const events = await CalendarMeeting.find({
    startsAt: { $gt: now, $lte: new Date(now.getTime() + 10 * 60_000) },
    allDayStart: null,
    $or: [
      { organizer: req.user._id },
      { guests: { $elemMatch: { user: req.user._id, status: { $in: reminderGuestStatuses } } } },
    ],
  }, { title: 1, room: 1, startsAt: 1 }).sort({ startsAt: 1 }).lean();
  res.json({ events: events.map(event => ({
    id: String(event._id), title: event.title, room: event.room, startsAt: event.startsAt,
  })) });
});

calendarRouter.get("/inbox", async (req, res) => {
  const viewer = String(req.user._id);
  const now = new Date();
  const [pending, updates] = await Promise.all([
    CalendarMeeting.aggregate([
      { $match: { guests: { $elemMatch: { user: req.user._id, status: "pending" } }, endsAt: { $gt: now } } },
      { $sort: { startsAt: 1, _id: 1 } },
      { $group: { _id: { $ifNull: ["$seriesId", "$_id"] }, meeting: { $first: "$$ROOT" }, count: { $sum: 1 } } },
      { $sort: { "meeting.startsAt": 1, "meeting._id": 1 } },
      { $limit: 100 },
    ]),
    CalendarNotice.find({ recipients: req.user._id, $or: [
      { endsAt: { $gt: now } },
      { endsAt: { $exists: false }, startsAt: { $gt: now } },
    ] }).sort({ createdAt: -1, _id: -1 }).limit(80).lean(),
  ]);
  const ids = updates.flatMap(update => update.meeting ? [update.meeting] : []);
  const current = ids.length ? await CalendarMeeting.find({ _id: { $in: ids }, "guests.user": req.user._id }).lean() : [];
  const links = new Map(current.filter(meeting => canSeePrivateDetails(meeting, viewer)).map(meeting => [String(meeting._id), serialize(meeting)]));
  res.json({
    pending: pending.map(item => ({ ...serialize(item.meeting), pendingCount: item.count })),
    updates: updates.map(update => ({
      id: String(update._id), title: update.title, kind: update.kind, startsAt: update.startsAt, allDayStart: update.allDayStart,
      meeting: links.get(String(update.meeting)) ?? null,
    })),
  });
});

calendarRouter.post("/meetings", async (req, res) => {
  const input = createInput.safeParse(req.body);
  const fields = await readMeetingInput(input, String(req.user._id));
  if (!fields) return res.status(400).json({ error: "Invalid meeting details or guest list" });
  const repeat = input.data.repeat;
  if (!repeat) {
    const meeting = await CalendarMeeting.create({ ...fields, organizer: req.user._id });
    notify(meeting);
    return res.status(201).json({ meeting: serialize(meeting) });
  }
  const seriesId = new mongoose.Types.ObjectId();
  const limit = repeat.frequency === "monthly" ? 24 : 52;
  const schedule = repeat.frequency === "weekdays"
    ? await WorkspaceSettings.findById("workspace").select("calendarNonWorkingDays").lean()
    : null;
  const dates = repeatDates(fields.startsAt, fields.endsAt, calendarZone(fields.timeZone), repeat.frequency,
    repeat.count ?? limit + 1, repeat.endOn, schedule?.calendarNonWorkingDays);
  if (dates.length < 2 || dates.length > limit) return res.status(400).json({ error: "Invalid calendar repeat range" });
  const entries = dates.map(({ startsAt, endsAt, dayOffset }) => ({
    ...fields, startsAt, endsAt, seriesId, frequency: repeat.frequency, organizer: req.user._id,
    allDayStart: fields.allDayStart ? shiftCalendarDay(fields.allDayStart, dayOffset) : null,
    allDayEnd: fields.allDayEnd ? shiftCalendarDay(fields.allDayEnd, dayOffset) : null,
  }));
  const [meeting] = await mongoose.connection.transaction(session => CalendarMeeting.insertMany(entries, { session }));
  notify(meeting);
  res.status(201).json({ meeting: serialize(meeting) });
});

calendarRouter.patch("/meetings/:id", async (req, res) => {
  const input = updateInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Invalid meeting details or guest list" });
  if (!userId.safeParse(req.params.id).success) return res.sendStatus(404);
  const match = { _id: req.params.id, organizer: req.user._id };
  const result = await mongoose.connection.transaction(async session => {
    const previous = await CalendarMeeting.findOne(match).session(session).lean();
    if (!previous) return { status: 404, error: "Meeting not found" };
    if (previous.revision !== input.data.revision) return { status: 409, error: "This meeting changed. Reopen it and try again." };
    const fields = await readMeetingInput(input, String(req.user._id), previous, session);
    if (!fields) return { status: 400, error: "Invalid meeting details or guest list" };
    const updateSeries = previous.seriesId && input.data.scope !== "occurrence";
    const members = updateSeries ? await CalendarMeeting.find({
      organizer: req.user._id, ...seriesScopeFilter(previous, input.data.scope),
      $or: [{ seriesException: { $ne: true } }, { _id: previous._id }],
    }).session(session).lean() : [previous];
    const changes = members.map(member => ({
      member,
      fields: member._id.equals(previous._id) ? fields : seriesFields(member, previous, fields),
    }));
    await CalendarMeeting.bulkWrite(changes.map(({ member, fields }) => ({
      updateOne: {
        filter: { _id: member._id },
        update: { $set: { ...fields, ...(previous.seriesId && !updateSeries ? { seriesException: true } : {}) }, $inc: { revision: 1 } },
      },
    })), { session });
    const meeting = await CalendarMeeting.findOne(match).session(session).lean();
    const previousGuests = members.flatMap(member => member.guests);
    const retained = new Set(guestIds(meeting));
    await writeNotice(meeting, previousGuests.map(guest => String(guest.user)).filter(id => retained.has(id)), "updated", session);
    await writeFormerGuestNotices(members, previous, "removed", retained, session);
    return { meeting, previousGuests, workspace: members.some(event => event.visibility === "workspace") };
  });
  if (result.error) return res.status(result.status).json({ error: result.error });
  notify(result.meeting, result.previousGuests, result.workspace ? "workspace" : "private");
  res.json({ meeting: serialize(result.meeting) });
});

calendarRouter.patch("/meetings/:id/time", async (req, res) => {
  const input = rescheduleInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Invalid meeting time" });
  if (!userId.safeParse(req.params.id).success) return res.sendStatus(404);
  const filter = { _id: req.params.id, organizer: req.user._id, allDayStart: null };
  const result = await mongoose.connection.transaction(async session => {
    const current = await CalendarMeeting.findOne(filter).session(session).lean();
    if (!current) return { status: 404, error: "Meeting not found" };
    if (current.revision !== input.data.revision) return { status: 409, error: "This meeting changed. Reopen it and try again." };
    const { startsAt, endsAt, restoreException } = input.data;
    const meeting = await CalendarMeeting.findOneAndUpdate(filter, {
      $set: { startsAt, endsAt, ...(current.seriesId ? { seriesException: restoreException ?? true } : {}) },
      $inc: { revision: 1 },
    }, { new: true, session }).lean();
    await writeNotice(meeting, guestIds(meeting), "updated", session);
    return { meeting };
  });
  if (result.error) return res.status(result.status).json({ error: result.error });
  notify(result.meeting);
  res.json({ meeting: serialize(result.meeting) });
});

calendarRouter.delete("/meetings/:id", async (req, res) => {
  const targetScope = scope.safeParse(req.query.scope);
  if (!targetScope.success || !userId.safeParse(req.params.id).success) return res.sendStatus(404);
  const result = await mongoose.connection.transaction(async session => {
    const meeting = await CalendarMeeting.findOne({ _id: req.params.id, organizer: req.user._id }).session(session).lean();
    if (!meeting) return null;
    const filter = { organizer: req.user._id, ...seriesScopeFilter(meeting, targetScope.data) };
    const members = await CalendarMeeting.find(filter).session(session).lean();
    await CalendarMeeting.deleteMany(filter).session(session);
    await writeFormerGuestNotices(members, meeting, "canceled", [], session);
    return { meeting, previousGuests: members.flatMap(event => event.guests), workspace: members.some(event => event.visibility === "workspace") };
  });
  if (!result) return res.status(404).json({ error: "Meeting not found" });
  notify(result.meeting, result.previousGuests, result.workspace ? "workspace" : "private");
  res.json({ ok: true });
});

calendarRouter.put("/meetings/:id/rsvp", async (req, res) => {
  const input = z.object({ status: responses, scope }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Invalid RSVP" });
  if (!userId.safeParse(req.params.id).success) return res.sendStatus(404);
  const target = { _id: req.params.id, "guests.user": req.user._id };
  const update = { $set: { "guests.$.status": input.data.status }, $inc: { revision: 1 } };
  const meeting = await mongoose.connection.transaction(async session => {
    const event = await CalendarMeeting.findOneAndUpdate(target, update, { new: true, session }).lean();
    if (event?.seriesId && input.data.scope !== "occurrence") {
      await CalendarMeeting.updateMany({
        $and: [seriesScopeFilter(event, input.data.scope), { _id: { $ne: event._id } }],
        "guests.user": req.user._id,
      }, update, { session });
    }
    return event;
  });
  if (!meeting) return res.status(404).json({ error: "Meeting not found" });
  notifyParticipants(meeting);
  res.json({ meeting: serialize(meeting) });
});

calendarRouter.post("/availability", async (req, res) => {
  const input = range.safeParse(req.body);
  const excluded = userId.safeParse(req.body?.excludeMeetingId);
  const people = z.array(userId).min(1).max(51).safeParse(req.body?.userIds);
  if (!input.success || !people.success) return res.status(400).json({ error: "Invalid availability request" });
  const { start, end } = input.data;
  const users = await User.find({ ...directoryFilter, _id: { $in: people.data } }, { _id: 1 }).lean();
  const ids = users.map(user => user._id);
  const busy = new Map(ids.map(id => [String(id), []]));
  const meetings = await CalendarMeeting.find({
    ...overlap(start, end),
    ...(excluded.success ? { $nor: [{ _id: excluded.data, organizer: req.user._id }] } : {}),
    $or: [
      { organizer: { $in: ids } },
      { guests: { $elemMatch: { user: { $in: ids }, status: { $in: busyGuestStatuses } } } },
    ],
  }, { organizer: 1, guests: 1, startsAt: 1, endsAt: 1 }).sort({ startsAt: 1 }).lean();
  for (const meeting of meetings) {
    const participants = [meeting.organizer, ...meeting.guests
      .filter(guest => busyGuestStatuses.includes(guest.status))
      .map(guest => guest.user)];
    for (const user of participants) {
      const blocks = busy.get(String(user));
      if (blocks) appendBusyBlock(blocks, meeting, start, end);
    }
  }
  res.json({ busy: Object.fromEntries([...busy].map(([id, blocks]) => [
    id, serializeBusyBlocks(blocks),
  ])) });
});
