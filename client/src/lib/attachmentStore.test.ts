import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";

import { clearDraftAttachments, createAttachmentStore, draftAttachmentStore } from "./attachmentStore.js";

afterEach(() => {
  clearDraftAttachments();
  mock.restoreAll();
});

describe("attachment store", () => {
  it("keeps each conversation's unsent attachments separate", () => {
    draftAttachmentStore("general").update(() => [{ key: "a" }]);

    assert.deepEqual(draftAttachmentStore("general").get(), [{ key: "a" }]);
    assert.deepEqual(draftAttachmentStore("random").get(), []);
  });

  it("notifies subscribers only when the attachments change", () => {
    const store = createAttachmentStore();
    const listener = mock.fn();
    const unsubscribe = store.subscribe(listener);

    store.update((previous) => previous);
    assert.equal(listener.mock.callCount(), 0);
    store.update(() => [{ key: "a" }]);
    assert.equal(listener.mock.callCount(), 1);
    unsubscribe();
    store.update(() => []);
    assert.equal(listener.mock.callCount(), 1);
  });

  it("discards drafts and releases their previews on logout", () => {
    const revoke = mock.method(URL, "revokeObjectURL", () => {});
    const store = draftAttachmentStore("general");
    store.update(() => [{ key: "a", previewUrl: "blob:edited", originalPreviewUrl: "blob:original" }]);

    clearDraftAttachments();

    assert.deepEqual(revoke.mock.calls.map((call) => call.arguments[0]), ["blob:edited", "blob:original"]);
    // An upload that was still running must not reach the next user's draft.
    store.update(() => [{ key: "late" }]);
    assert.deepEqual(draftAttachmentStore("general").get(), []);
  });
});
