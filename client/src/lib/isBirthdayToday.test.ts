import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ageOnLocalDate, isBirthdayToday } from "./isBirthdayToday.js";

describe("isBirthdayToday", () => {
  const today = new Date(2026, 10, 30, 12);

  it("matches the current local calendar day", () => {
    assert.equal(isBirthdayToday("11-30", today), true);
    assert.equal(isBirthdayToday("11-29", today), false);
  });

  it("handles leap day and rejects invalid dates", () => {
    assert.equal(isBirthdayToday("02-29", new Date(2028, 1, 29)), true);
    assert.equal(isBirthdayToday("02-29", new Date(2026, 1, 28)), false);
    assert.equal(isBirthdayToday("02-30", today), false);
    assert.equal(isBirthdayToday(null, today), false);
  });

  it("calculates age using the local calendar day", () => {
    assert.equal(ageOnLocalDate("12-01", 2000, new Date(2026, 11, 1, 12)), 26);
    assert.equal(ageOnLocalDate("12-02", 2000, new Date(2026, 11, 1, 12)), 25);
    assert.equal(ageOnLocalDate("12-02", 2026, new Date(2026, 11, 1, 12)), null);
  });
});
