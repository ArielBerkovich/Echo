import assert from "node:assert/strict";
import { it } from "node:test";
import { sanitizeMessageActions } from "./actionRequests.js";

const webhook = { webhookUrl: "https://hooks.example.com/actions", webhookSecret: "long-test-secret-123" };
const item = { id: "access", label: "Allow access?" };
const button = { id: "always_accept", label: "Always accept" };

it("supports custom buttons alongside legacy actions", () => {
  const actions = sanitizeMessageActions({ ...webhook, items: [
    { ...item, buttons: [button] },
    { id: "other", label: "Another request", buttonLabel: "Allow" },
  ] });
  assert.deepEqual(actions.items[0].buttons, [{ ...button, style: "secondary" }]);
  assert.equal(actions.items[0].response, null);
  assert.equal(actions.items[1].buttonLabel, "Allow");
  assert.equal(actions.items[1].declineButtonLabel, "Decline");
  assert.equal(actions.items[1].buttons, undefined);
});

it("rejects empty, oversized, ambiguous and malformed button lists", () => {
  for (const buttons of [
    [], [button, { ...button, label: "Other" }], [{ ...button, label: " " }],
    [{ ...button, id: "invalid id" }], [{ ...button, style: "invalid" }],
    [{ ...button, label: "x".repeat(33) }],
    Array.from({ length: 9 }, (_, i) => ({ ...button, id: String(i) })),
  ]) {
    assert.equal(sanitizeMessageActions({ ...webhook, items: [{ ...item, buttons }] }), null);
  }
});
