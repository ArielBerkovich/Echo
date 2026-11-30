import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCalendarDay, readCelebrationClaim } from "./annualCelebration.js";

describe("annual celebration dates", () => {
  it("accepts real calendar dates without normalizing invalid ones", () => {
    assert.equal(parseCalendarDay("2024-02-29")?.toISOString(), "2024-02-29T00:00:00.000Z");
    for (const value of ["2025-02-29", "2024-04-31", "2024-2-09", "2024-01-01T00:00:00Z", null]) {
      assert.equal(parseCalendarDay(value), null);
    }
  });

  it("allows local dates on either side of UTC midnight and keeps their year", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const claimId = "a".repeat(32);
    assert.deepEqual(readCelebrationClaim({ date: "2025-12-31", claimId }, now), {
      year: 2025, monthDay: "12-31", claimId,
    });
    assert.equal(readCelebrationClaim({ date: "2026-01-02" }, now).year, 2026);
    assert.ok(readCelebrationClaim({ date: "2025-12-30" }, now).error);
    assert.ok(readCelebrationClaim({ date: "2026-01-03" }, now).error);
    assert.ok(readCelebrationClaim({ date: "2026-01-01", claimId: "z".repeat(32) }, now).error);
  });
});
