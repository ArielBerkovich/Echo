import { config } from "../config.js";
import { parseCalendarDay } from "../lib/annualCelebration.js";
import { Channel } from "../models/Channel.js";
import { Message } from "../models/Message.js";
import { User } from "../models/User.js";
import { WorkspaceSettings } from "../models/WorkspaceSettings.js";
import { emitToChannel, emitToUser, getIO } from "../realtime.js";

const kinds = ["birthday", "workAnniversary"] as const;
const recentMs = 90 * 86_400_000;
type CelebrationKind = typeof kinds[number];

const workspaceCelebrationUsers = {
  username: { $nin: ["system", "azure", "azure-bot"] },
  avatarUrlOverride: null,
  isAdmin: { $ne: true },
  deprecated: { $ne: true },
  hidden: { $ne: true },
};

export async function listCalendarCelebrations(month: string) {
  const year = Number(month.slice(0, 4));
  const monthDay = new RegExp(`^${month.slice(5)}-\\d{2}$`);
  const startDate = new RegExp(`^\\d{4}-${month.slice(5)}-\\d{2}$`);
  const users = await User.find({
    ...workspaceCelebrationUsers,
    $or: [
      { birthday: monthDay, announceBirthday: { $ne: false } },
      { organizationStartDate: startDate, announceWorkAnniversary: { $ne: false } },
    ],
  }, { displayName: 1, avatarKey: 1, birthday: 1, organizationStartDate: 1, announceBirthday: 1, announceWorkAnniversary: 1 })
    .sort({ displayName: 1, _id: 1 }).lean();

  function occurrence(day: string) {
    const date = `${month}-${day}`;
    if (parseCalendarDay(date)) return date;
    return day === "29" && month.endsWith("-02") ? `${month}-28` : null;
  }

  const events: { id: string; kind: CelebrationKind; date: string; name: string; avatarUrl: string | null }[] = [];
  for (const user of users) {
    const name = user.displayName;
    const avatarUrl = user.avatarKey ? `/api/files/${user.avatarKey}` : null;
    if (user.announceBirthday !== false && monthDay.test(user.birthday)) {
      const date = occurrence(user.birthday.slice(3));
      if (date) events.push({ id: `birthday:${user._id}`, kind: "birthday", date, name, avatarUrl });
    }
    const start = parseCalendarDay(user.organizationStartDate);
    if (user.announceWorkAnniversary !== false && start && start.getUTCFullYear() < year && startDate.test(user.organizationStartDate)) {
      const date = occurrence(user.organizationStartDate.slice(8));
      if (date) events.push({ id: `workAnniversary:${user._id}`, kind: "workAnniversary", date, name, avatarUrl });
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date));
}

export function celebrationDay(now: Date, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map(({ type, value }) => [type, value]));
  if (Number(parts.hour) < 9) return null;
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  const monthDays = [day.slice(5)];
  if (monthDays[0] === "02-28" && !parseCalendarDay(`${parts.year}-02-29`)) monthDays.push("02-29");
  return { day, year: Number(parts.year), monthDays };
}

function markdownLiteral(value: string) {
  return value.replace(/[\s\u202a-\u202e\u2066-\u2069]+/gu, " ").trim()
    .replace(/[!-\/:-@[-`{-~]/g, "\\$&");
}

export function celebrationBody(kind: CelebrationKind, people: { displayName: string; username?: string; years?: number }[], workspaceName?: string) {
  const names = people.map(({ username, displayName }) =>
    username && username !== "everyone" && /^[a-z0-9_.-]+$/.test(username)
      ? `@${username}`
      : markdownLiteral(displayName));
  const name = names[0];
  const single = names.length === 1;
  if (kind === "birthday") {
    const heading = single ? `Happy birthday, ${name}!` : "Happy birthday!";
    const wish = single ? "Wishing you a wonderful day and a great year ahead!"
      : `Join us in celebrating these teammates today.\n\n${names.map(person => `- **${person}**`).join("\n")}\n\nWe hope you each have a wonderful birthday and a great year ahead!`;
    return `🎂 **${heading}**\n\n${wish}`;
  }
  const workspace = workspaceName?.trim();
  const branded = workspace && workspace.toLowerCase() !== "echo";
  const organization = branded ? markdownLiteral(workspace) : "the team";
  const occasion = branded ? `${organization}versary` : "work anniversary";
  const tenure = (years: number) => `${years} ${years === 1 ? "year" : "years"}`;
  const heading = single ? `Happy ${occasion}, ${name}!` : `Happy ${occasion}!`;
  const peopleText = single ? `Today is your work anniversary and marks **${tenure(people[0].years)}** with ${organization}.`
    : `Join us in celebrating today’s work anniversaries.\n\n${people.map((person, index) => `- **${names[index]}** · ${tenure(person.years)}`).join("\n")}`;
  return `🎉 **${heading}**\n\n${peopleText}\n\nThank you for everything you bring to ${organization}. We’re glad you’re here!`;
}

export async function postDailyCelebrations(now = new Date(), timeZone = config.celebrationTimeZone) {
  const date = celebrationDay(now, timeZone);
  if (!date) return;
  const existing = await Message.find({ "annualCelebration.day": date.day }, { "annualCelebration.kind": 1 }).lean();
  const due = kinds.filter(kind => !existing.some(message => message.annualCelebration.kind === kind));
  if (!due.length) return;

  const anniversaries = new RegExp(`^\\d{4}-(?:${date.monthDays.join("|")})$`);
  const occasionFilter = {
    birthday: { birthday: { $in: date.monthDays }, announceBirthday: { $ne: false } },
    workAnniversary: { organizationStartDate: anniversaries, announceWorkAnniversary: { $ne: false } },
  };
  const candidates = await User.find({
    ...workspaceCelebrationUsers,
    $or: due.map(kind => occasionFilter[kind]),
  }, { username: 1, displayName: 1, birthday: 1, organizationStartDate: 1, announceBirthday: 1, announceWorkAnniversary: 1, lastSeenAt: 1 })
    .sort({ displayName: 1, _id: 1 }).lean();
  if (!candidates.length) return;

  const cutoff = now.getTime() - recentMs;
  const seenRecently = user => user.lastSeenAt?.getTime() >= cutoff;
  const [channel, echo, workspace, sockets] = await Promise.all([
    Channel.findOne({ name: "general", type: "public", isArchived: { $ne: true } }, { _id: 1 }).lean(),
    User.findOne({ username: "system" }, { _id: 1 }).lean(),
    WorkspaceSettings.findById("workspace", { name: 1 }).lean(),
    candidates.some(user => !seenRecently(user)) ? (getIO()?.fetchSockets() ?? []) : [],
  ]);
  if (!channel || !echo) return;
  const online = new Set(sockets.map(socket => socket.data?.userId));
  const users = candidates.filter(user => seenRecently(user) || online.has(String(user._id)));

  for (const kind of due) {
    const eligible = users.flatMap(user => {
      if (kind === "birthday") {
        return user.announceBirthday !== false && date.monthDays.includes(user.birthday) ? [user] : [];
      }
      const start = parseCalendarDay(user.organizationStartDate);
      const years = start ? date.year - start.getUTCFullYear() : 0;
      return user.announceWorkAnniversary !== false && years > 0 && anniversaries.test(user.organizationStartDate)
        ? [{ ...user, years }] : [];
    });
    if (!eligible.length) continue;
    const announced = await Message.distinct("annualCelebration.userIds", {
      "annualCelebration.kind": kind,
      "annualCelebration.year": date.year,
      "annualCelebration.userIds": { $in: eligible.map(user => user._id) },
    });
    const announcedIds = new Set(announced.map(String));
    const people = eligible.filter(user => !announcedIds.has(String(user._id)));
    if (!people.length) continue;
    const recipientIds = people.map(user => user._id);
    let message;
    try {
      // One atomic insert reserves the day and the recipients and creates the
      // normal channel message. Only the winning replica sends it live.
      message = await Message.create({
        channel: channel._id,
        author: echo._id,
        body: celebrationBody(kind, people, workspace?.name),
        mentionedUserIds: recipientIds,
        annualCelebration: { kind, day: date.day, year: date.year, userIds: recipientIds },
      });
    } catch (error) {
      if (error?.code === 11000) continue;
      throw error;
    }
    await message.populate("author");
    emitToChannel(String(channel._id), "message:new", message.toPublicJSON());
    for (const id of recipientIds) emitToUser(String(id), "activity:bump");
  }
}
