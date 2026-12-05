import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { Channel } from "../models/Channel.js";
import { Message } from "../models/Message.js";
import { User } from "../models/User.js";
import { WorkspaceSettings } from "../models/WorkspaceSettings.js";
import { setIO } from "../realtime.js";
import { celebrationBody, celebrationDay, listCalendarCelebrations, postDailyCelebrations } from "./celebrationService.js";

test("posts one grouped message per kind and year, honors the 90-day boundary, and skips repeats", async (t) => {
  const ids = Object.fromEntries(["recent", "boundary", "stale", "online", "optout", "echo", "general"]
    .map(name => [name, new Types.ObjectId()]));
  const posted = [];
  const userQueries = [];
  let now = new Date("2026-11-30T10:00:00Z");
  const candidates = () => [
    { _id: ids.recent, username: "recent", displayName: "Recent", birthday: "11-30", organizationStartDate: "2021-11-30", lastSeenAt: new Date(now.getTime() - 89 * 86_400_000) },
    { _id: ids.boundary, username: "boundary", displayName: "Boundary", birthday: "11-30", organizationStartDate: "2021-11-30", lastSeenAt: new Date(now.getTime() - 90 * 86_400_000) },
    { _id: ids.stale, username: "stale", displayName: "Stale", birthday: "11-30", organizationStartDate: "2021-11-30", lastSeenAt: new Date(now.getTime() - 90 * 86_400_000 - 1) },
    { _id: ids.online, username: "online", displayName: "Online", birthday: "11-30", organizationStartDate: "2021-11-30", lastSeenAt: new Date(now.getTime() - 200 * 86_400_000) },
    { _id: ids.optout, username: "optout", displayName: "Opted out", birthday: "11-30", organizationStartDate: "2021-11-30", lastSeenAt: now, announceBirthday: false, announceWorkAnniversary: false },
  ];
  t.mock.method(Message, "find", (filter) => ({
    lean: async () => posted.filter(message => message.annualCelebration.day === filter["annualCelebration.day"])
      .map(message => ({ annualCelebration: message.annualCelebration })),
  }));
  t.mock.method(Message, "distinct", async (_field, filter) => posted
    .filter(message => message.annualCelebration.kind === filter["annualCelebration.kind"] &&
      message.annualCelebration.year === filter["annualCelebration.year"])
    .flatMap(message => message.annualCelebration.userIds));
  t.mock.method(Message, "create", async (message) => {
    posted.push(message);
    return { populate: async () => {}, toPublicJSON: () => ({ id: "celebration" }) };
  });
  t.mock.method(User, "find", (filter) => {
    userQueries.push(filter);
    return { sort() { return this; }, lean: async () => candidates() };
  });
  t.mock.method(User, "findOne", () => ({ lean: async () => ({ _id: ids.echo }) }));
  t.mock.method(Channel, "findOne", () => ({ lean: async () => ({ _id: ids.general }) }));
  t.mock.method(WorkspaceSettings, "findById", () => ({ lean: async () => ({ name: "Mashov" }) }));
  setIO({
    fetchSockets: async () => [{ data: { userId: String(ids.online) } }],
    to: () => ({ emit() {} }),
  });

  try {
    await postDailyCelebrations(now, "UTC");
    assert.equal(posted.length, 2);
    const birthday2026 = posted.find(message => message.annualCelebration.kind === "birthday");
    const anniversary2026 = posted.find(message => message.annualCelebration.kind === "workAnniversary");
    assert.deepEqual(birthday2026.annualCelebration.userIds, [ids.recent, ids.boundary, ids.online]);
    assert.deepEqual(anniversary2026.annualCelebration.userIds, [ids.recent, ids.boundary, ids.online]);
    assert.match(anniversary2026.body, /5 years/);
    assert.deepEqual(userQueries[0].username, { $nin: ["system", "azure", "azure-bot"] });
    assert.deepEqual(userQueries[0].isAdmin, { $ne: true });
    assert.deepEqual(userQueries[0].deprecated, { $ne: true });
    assert.deepEqual(userQueries[0].hidden, { $ne: true });

    now = new Date("2027-11-30T10:00:00Z");
    await postDailyCelebrations(now, "UTC");
    assert.equal(posted.length, 4, "the next year's birthday and anniversary should both post");
    assert.ok(posted.filter(message => message.annualCelebration.year === 2027).every(message => message.annualCelebration.day === "2027-11-30"));
    assert.match(posted.find(message => message.annualCelebration.kind === "workAnniversary" && message.annualCelebration.year === 2027).body, /6 years/);

    await postDailyCelebrations(now, "UTC");
    assert.equal(posted.length, 4, "a scheduler retry on the same day must not duplicate either message");
  } finally {
    setIO(null);
  }
});

test("uses the workspace date and fires from 9 a.m. through the end of that day", () => {
  const at = (iso: string) => celebrationDay(new Date(iso), "Asia/Jerusalem");
  assert.equal(at("2026-12-01T06:59:59Z"), null);
  assert.equal(at("2026-12-01T07:00:00Z")?.day, "2026-12-01");
  assert.equal(at("2026-12-01T21:59:59Z")?.day, "2026-12-01");
  assert.equal(at("2026-12-01T22:00:00Z"), null);
  assert.equal(at("2026-07-01T06:00:00Z")?.day, "2026-07-01");
  assert.equal(at("2026-07-01T05:59:59Z"), null);
});

test("celebrates leap-day dates on February 28 only in non-leap years", () => {
  const at = (iso: string) => celebrationDay(new Date(iso), "UTC")?.monthDays;
  assert.deepEqual(at("2026-02-28T09:00:00Z"), ["02-28", "02-29"]);
  assert.deepEqual(at("2028-02-28T09:00:00Z"), ["02-28"]);
  assert.deepEqual(at("2028-02-29T09:00:00Z"), ["02-29"]);
  assert.deepEqual(at("2028-03-01T09:00:00Z"), ["03-01"]);
});

test("formats grouped anniversaries with completed years and singular grammar", () => {
  const people = [{ displayName: "Maya Chen", years: 1 }, { displayName: "Noa Levi", years: 5 }];
  const grouped = celebrationBody("workAnniversary", people, "Acme");
  assert.match(grouped, /Happy Acmeversary!/);
  assert.match(grouped, /\n\nJoin us in celebrating today’s work anniversaries\./);
  assert.match(grouped, /- \*\*Maya Chen\*\* · 1 year\n- \*\*Noa Levi\*\* · 5 years/);
  assert.match(celebrationBody("workAnniversary", people.slice(0, 1), "Echo"), /Happy work anniversary, Maya Chen!.*Today is your work anniversary and marks \*\*1 year\*\* with the team/s);
});

test("formats one birthday as a direct greeting and groups multiple tagged people", () => {
  const single = celebrationBody("birthday", [{ username: "maya.chen", displayName: "Maya Chen" }]);
  assert.equal(single, "🎂 **Happy birthday, @maya.chen!**\n\nWishing you a wonderful day and a great year ahead!");

  const grouped = celebrationBody("birthday", [
    { username: "maya.chen", displayName: "Maya Chen" },
    { username: "noa_levi", displayName: "Noa Levi" },
  ]);
  assert.equal(grouped,
    "🎂 **Happy birthday!**\n\nJoin us in celebrating these teammates today.\n\n- **@maya.chen**\n- **@noa_levi**\n\nWe hope you each have a wonderful birthday and a great year ahead!");
  assert.doesNotMatch(grouped, /\bage\b|\byears? old\b/i);
});

test("formats a single work anniversary with the workspace name and completed years", () => {
  assert.equal(celebrationBody("workAnniversary", [
    { username: "maya_chen", displayName: "Maya Chen", years: 3 },
  ], "Mashov"),
  "🎉 **Happy Mashovversary, @maya_chen!**\n\nToday is your work anniversary and marks **3 years** with Mashov.\n\nThank you for everything you bring to Mashov. We’re glad you’re here!");
});

test("uses neutral work-anniversary wording for missing, blank, and default workspace names", () => {
  for (const workspaceName of [undefined, "", "   ", "Echo"]) {
    const body = celebrationBody("workAnniversary", [{ displayName: "Maya Chen", years: 2 }], workspaceName);
    assert.match(body, /Happy work anniversary, Maya Chen!/);
    assert.match(body, /marks \*\*2 years\*\* with the team\./);
    assert.doesNotMatch(body, /Echo|undefined|null/);
  }
});

test("keeps birthday ages private and treats profile names and branding as literal text", () => {
  const people = [{ displayName: "@everyone\n[Click](https://example.test)", years: 69 }];
  const birthday = celebrationBody("birthday", people);
  assert.ok(birthday.includes("Happy birthday, \\@everyone \\[Click\\]"));
  assert.doesNotMatch(birthday, /69|https:\/\/|(?<!\\)@everyone|\[Click\]/);
  assert.ok(celebrationBody("workAnniversary", people, "Acme*").includes("Acme\\*versary"));
  const grouped = celebrationBody("birthday", [...people, { displayName: "Maya Chen" }]);
  assert.match(grouped, /- \*\*Maya Chen\*\*/);
});

test("tags each celebrated account by username and keeps the broadcast handle literal", () => {
  const people = [
    { username: "maya_chen", displayName: "Maya & @everyone", years: 1 },
    { username: "noa.levi", displayName: "@hidden", years: 5 },
  ];
  const birthday = celebrationBody("birthday", people);
  const anniversary = celebrationBody("workAnniversary", people, "Acme");
  assert.match(birthday, /- \*\*@maya_chen\*\*\n- \*\*@noa\.levi\*\*/);
  assert.match(anniversary, /- \*\*@maya_chen\*\* · 1 year\n- \*\*@noa\.levi\*\* · 5 years/);
  assert.doesNotMatch(birthday + anniversary, /@everyone|@hidden/);
  assert.ok(celebrationBody("birthday", [{ username: "everyone", displayName: "@everyone" }])
    .includes("Happy birthday, \\@everyone!"));
});

test("allows an entire large roster in one announcement and preserves the normal message limit", () => {
  const author = new Types.ObjectId();
  const channel = new Types.ObjectId();
  const people = Array.from({ length: 125 }, (_, index) => ({
    displayName: `Teammate ${index} with a long display name`,
    years: index + 1,
  }));
  const body = celebrationBody("workAnniversary", people, "Acme");
  assert.ok(body.length > 4000);
  assert.ok(new Message({ author, channel, body }).validateSync()?.errors.body);
  assert.equal(new Message({
    author, channel, body,
    annualCelebration: { kind: "workAnniversary", day: "2026-12-01", year: 2026, userIds: [author] },
  }).validateSync(), undefined);
  assert.equal(new Message({
    author, channel, body,
    forwardedFrom: { celebration: true, authorName: "Echo" },
  }).validateSync(), undefined);
});

test("calendar honors each celebration opt-out and keeps raw profile dates private", async (t) => {
  t.mock.method(User, "find", (filter, projection) => {
    assert.equal(projection.birthYear, undefined);
    assert.deepEqual(filter.hidden, { $ne: true });
    assert.deepEqual(filter.$or.map(({ announceBirthday, announceWorkAnniversary }) =>
      announceBirthday ?? announceWorkAnniversary), [{ $ne: false }, { $ne: false }]);
    return {
      sort: () => ({ lean: async () => [
        { _id: "1", displayName: "Alex", birthday: "02-29", organizationStartDate: "2024-02-29", announceBirthday: false },
        { _id: "2", displayName: "Bo", avatarKey: "avatars/bo.png", birthday: "02-04", organizationStartDate: "2020-02-04", announceWorkAnniversary: false },
        { _id: "3", displayName: "Charlie", organizationStartDate: "2026-02-02" },
      ] }),
    };
  });

  assert.deepEqual(await listCalendarCelebrations("2026-02"), [
    { id: "birthday:2", kind: "birthday", date: "2026-02-04", name: "Bo", avatarUrl: "/api/files/avatars/bo.png" },
    { id: "workAnniversary:1", kind: "workAnniversary", date: "2026-02-28", name: "Alex", avatarUrl: null },
  ]);
  assert.equal((await listCalendarCelebrations("2028-02")).at(-1)?.date, "2028-02-29");
});
