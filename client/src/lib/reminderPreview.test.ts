import { test } from "node:test";
import assert from "node:assert/strict";
import { reminderPreview } from "./reminderPreview.js";

test("reminder previews signal truncation without splitting emoji or combining marks", () => {
  assert.equal(reminderPreview("Short message"), "Short message");
  assert.equal(reminderPreview("**Review** [logs](https://example.test)"), "Review logs");
  assert.equal(reminderPreview("a".repeat(158) + "👩🏽‍💻" + "tail"), "a".repeat(158) + "👩🏽‍💻…");
  assert.equal(reminderPreview("e\u0301".repeat(200)), "e\u0301".repeat(159) + "…");
  assert.equal(reminderPreview("a".repeat(160)), "a".repeat(160));
});
