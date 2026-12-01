import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { Message } from "../models/Message.js";
import { celebrationBody, celebrationDay } from "./celebrationService.js";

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
