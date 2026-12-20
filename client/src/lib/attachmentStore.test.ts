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

  it("notifies subscribers when attachments or upload errors change", () => {
    const store = createAttachmentStore();
    const listener = mock.fn();
    const unsubscribe = store.subscribe(listener);

    store.update((previous) => previous);
    assert.equal(listener.mock.callCount(), 0);
    store.update(() => [{ key: "a" }]);
    assert.equal(listener.mock.callCount(), 1);
    store.setError("Upload failed");
    store.setError("Upload failed");
    assert.equal(listener.mock.callCount(), 2);
    unsubscribe();
    store.update(() => []);
    assert.equal(listener.mock.callCount(), 2);
  });

  it("discards drafts and releases both image previews on logout", () => {
    const revoke = mock.method(URL, "revokeObjectURL", () => {});
    const store = draftAttachmentStore("general");
    const attachment = {
      key: "a",
      previewUrl: "blob:edited",
      originalPreviewUrl: "blob:original",
    };
    store.update(() => [attachment]);

    clearDraftAttachments();

    assert.deepEqual(revoke.mock.calls.map((call) => call.arguments[0]), [
      attachment.previewUrl,
      attachment.originalPreviewUrl,
    ]);
    assert.deepEqual(store.get(), []);
    assert.deepEqual(draftAttachmentStore("general").get(), []);
  });

  it("ignores late uploads, errors and submissions after logout", () => {
    const store = draftAttachmentStore("general");
    store.update(() => [{ key: "a" }]);
    assert.equal(store.beginSubmission(), true);

    clearDraftAttachments();

    const resetDraft = mock.fn(() => true);
    store.update(() => [{ key: "late" }]);
    store.setError("late failure");
    store.finishSubmission([], resetDraft);

    assert.deepEqual(store.get(), []);
    assert.equal(store.getError(), null);
    assert.equal(store.getSubmitting(), false);
    assert.equal(store.beginSubmission(), false);
    assert.equal(resetDraft.mock.callCount(), 0);
    assert.deepEqual(draftAttachmentStore("general").get(), []);
  });
});
