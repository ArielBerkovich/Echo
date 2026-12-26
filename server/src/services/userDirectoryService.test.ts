import assert from "node:assert/strict";
import { test } from "node:test";
import { PUBLIC_USER_FIELDS, publicUser, User } from "../models/User.js";
import { listDirectoryUsers } from "./userDirectoryService.js";

test("directory search applies bounded pagination and an escaped term filter", async () => {
  const originalFind = User.find;
  let filter;
  let skip;
  let limit;
  User.find = (value) => {
    filter = value;
    return {
      sort() { return this; },
      skip(value) { skip = value; return this; },
      limit(value) { limit = value; return Promise.resolve([]); },
    };
  };
  try {
    await listDirectoryUsers({ skip: 25, limit: 51, query: "ann.+" });
    assert.equal(skip, 25);
    assert.equal(limit, 51);
    assert.equal(filter.username.$ne, "system");
    assert.deepEqual(filter.hidden, { $ne: true });
    assert.equal(filter.$or[0].username.source, "ann\\.\\+");
    await listDirectoryUsers({ query: "ann.+", includeHidden: true });
    assert.equal(filter.hidden, undefined);
    assert.equal(filter.$or[0].username.source, "ann\\.\\+");
    assert.equal(filter.username.$ne, "system");

  } finally {
    User.find = originalFind;
  }
});

test("projected directory records preserve public profiles and exclude private fields", () => {
  const user = new User({
    username: "alex", displayName: "Alex", passwordHash: "private", rhssoSubject: "private",
    birthday: "02-29", birthYear: 2000, avatarKey: "avatar.png", hidden: true, deprecated: true,
    mustResetPassword: true, onboarded: true,
  });
  const projected = () => Object.fromEntries(["_id", ...PUBLIC_USER_FIELDS.split(" ")].map(key => [key, user.get(key)]));
  assert.equal("passwordHash" in projected(), false);
  const profile = publicUser(projected());
  assert.deepEqual(profile, user.toPublicJSON());
  assert.equal(profile.canChangePassword, false);
  assert.equal(profile.avatarUrl, "/api/files/avatar.png");
  assert.equal("rhssoSubject" in profile, false);
  user.isAdmin = true;
  user.echoPasswordEnabled = true;
  user.avatarUrlOverride = "/service.png";
  const admin = publicUser(projected());
  assert.equal(admin.canChangePassword, true);
  assert.equal(admin.birthday, null);
  assert.equal(admin.birthYear, null);
  assert.equal(admin.avatarUrl, "/service.png");
});
