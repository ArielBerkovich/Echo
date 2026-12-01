import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ageOnDate, isBirthDate, organizationTenureYears, User } from "./User.js";

describe("User.toPublicJSON", () => {
  it("exposes built-in avatar overrides", () => {
    const user = new User({ username: "azure-bot", displayName: "azure bot", passwordHash: "x", avatarUrlOverride: "/azure-devops-icon.svg" });
    assert.equal(user.toPublicJSON().avatarUrl, "/azure-devops-icon.svg");
  });
  it("serializes public user fields and hides sensitive data", () => {
    const user = new User({
      username: "alice",
      displayName: "Alice",
      passwordHash: "hash",
      avatarKey: "avatar.png",
      isAdmin: true,
      mustResetPassword: true,
      onboarded: true,
    });

    const json = user.toPublicJSON();

    assert.deepEqual(Object.keys(json).sort(), [
      "avatarUrl",
      "birthYear",
      "birthday",
      "canChangePassword",
      "deprecated",
      "displayName",
      "hidden",
      "id",
      "isAdmin",
      "mustResetPassword",
      "onboarded",
      "username",
    ]);
    assert.equal(json.username, "alice");
    assert.equal(json.avatarUrl, "/api/files/avatar.png");
    assert.equal(json.passwordHash, undefined);
    assert.equal(json.canChangePassword, true);
    assert.equal(json.deprecated, false);
  });

  it("uses null avatar URLs and boolean defaults", () => {
    const user = new User({ username: "bob", displayName: "Bob", passwordHash: "hash" });
    const json = user.toPublicJSON();

    assert.equal(json.avatarUrl, null);
    assert.equal(json.isAdmin, false);
    assert.equal(json.mustResetPassword, false);
    assert.equal(json.onboarded, false);
    assert.equal(json.deprecated, false);
    assert.equal(json.canChangePassword, true);
  });

  it("keeps legacy profile dates private for the admin account", () => {
    const admin = new User({
      username: "admin", displayName: "Admin", isAdmin: true, passwordHash: "hash",
      birthday: "06-15", birthYear: 1990, organizationStartDate: "2020-06-15",
    });
    assert.equal(admin.toPublicJSON().birthday, null);
    assert.equal(admin.toPublicJSON().birthYear, null);
    const profile = admin.toSelfJSON();
    assert.equal(profile.organizationStartDate, null);
    assert.equal(profile.announceBirthday, false);
    assert.equal(profile.announceWorkAnniversary, false);
  });

  it("does not expose password changes for SSO identities", () => {
    const user = new User({
      username: "sso-user",
      displayName: "SSO User",
      passwordHash: "placeholder",
      authOrigin: "rhsso",
      rhssoIssuer: "https://sso.example.test/realms/echo",
      rhssoSubject: "subject-1",
    });

    assert.equal(user.toPublicJSON().canChangePassword, false);
  });

  it("exposes a persisted deprecated status without changing the display name", () => {
    const user = new User({ username: "former-member", displayName: "Former Member", passwordHash: "hash", deprecated: true });

    assert.equal(user.toPublicJSON().deprecated, true);
    assert.equal(user.toPublicJSON().displayName, "Former Member");
  });

  it("defaults channel stars independently from VIP users", () => {
    const user = new User({ username: "bob", displayName: "Bob", passwordHash: "hash" });

    assert.deepEqual(user.starredChannels, []);
    assert.deepEqual(user.vips, []);
  });
});

 it("keeps visibility independent of archival", () => {
  for (const deprecated of [false, true]) {
    for (const hidden of [false, true]) {
      const user = new User({ username: "person", displayName: "Person", passwordHash: "hash", deprecated, hidden });
      assert.equal(user.toPublicJSON().hidden, hidden);
      assert.equal(user.toPublicJSON().deprecated, deprecated);
    }
  }
});

describe("User birthday", () => {
  it("validates recurring dates, including leap day", () => {
    const user = new User({ username: "birthday", displayName: "Birthday", passwordHash: "hash" });
    assert.equal(user.toSelfJSON().birthday, null);
    for (const birthday of ["02-29", "12-31", null]) {
      user.birthday = birthday;
      assert.equal(user.validateSync(), undefined);
    }
    for (const birthday of ["02-30", "04-31", "00-01", "01-00", "1-01", "2000-01-01"]) {
      user.birthday = birthday;
      assert.ok(user.validateSync()?.errors.birthday);
    }
  });

  it("includes the birthday in public and account-owner payloads", () => {
    const user = new User({ username: "birthday", displayName: "Birthday", passwordHash: "hash", birthday: "02-29", birthYear: 2000, organizationStartDate: "2020-05-24" });
    assert.equal(user.toSelfJSON().birthday, "02-29");
    assert.equal(user.toSelfJSON().birthYear, 2000);
    assert.equal(user.toPublicJSON().birthday, "02-29");
    assert.equal(user.toPublicJSON().birthYear, 2000);
    assert.equal(user.toSelfJSON().organizationStartDate, "2020-05-24");
    assert.equal(Object.hasOwn(user.toPublicJSON(), "organizationStartDate"), false);
  });
});

it("calculates age at the date boundary and rejects impossible birth dates", () => {
  const before = new Date("2026-05-23T23:59:59Z");
  const on = new Date("2026-05-24T00:00:00Z");
  assert.equal(ageOnDate("05-24", 2000, before), 25);
  assert.equal(ageOnDate("05-24", 2000, on), 26);
  assert.equal(ageOnDate("05-24", null, on), null);
  assert.equal(ageOnDate("05-24", 2026, on), 0);
  assert.equal(isBirthDate("05-24", 2026, before), false);
  assert.equal(isBirthDate("02-29", 2001, on), false);
  assert.equal(isBirthDate("02-29", 2000, on), true);
  assert.equal(isBirthDate("02-29", "2000", on), false);
});

it("calculates organization tenure at the anniversary boundary", () => {
  assert.equal(organizationTenureYears("2021-11-30", new Date("2026-11-29T23:59:59Z")), 4);
  assert.equal(organizationTenureYears("2021-11-30", new Date("2026-11-30T00:00:00Z")), 5);
  assert.equal(organizationTenureYears("2026-12-01", new Date("2026-11-30T00:00:00Z")), null);
  assert.equal(organizationTenureYears("2021-02-30", new Date("2026-11-30T00:00:00Z")), null);
});
