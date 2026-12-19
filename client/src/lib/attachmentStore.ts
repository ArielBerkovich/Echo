export function revokePreview(attachment) {
  if (attachment?.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(attachment.previewUrl);
  if (attachment?.originalPreviewUrl?.startsWith("blob:") && attachment.originalPreviewUrl !== attachment.previewUrl) {
    URL.revokeObjectURL(attachment.originalPreviewUrl);
  }
}

// Holds a composer's pending attachments outside React, so an upload can finish
// and be recorded even after the composer that started it has unmounted.
export function createAttachmentStore() {
  let attachments = [];
  const listeners = new Set<() => void>();
  return {
    get: () => attachments,
    update(updater) {
      const next = updater(attachments);
      if (next === attachments) return;
      attachments = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const draftStores = new Map<string, ReturnType<typeof createAttachmentStore>>();

// Unsent attachments for one conversation. Kept in memory only: switching
// conversations preserves them, while a reload or logout discards them.
export function draftAttachmentStore(key: string) {
  let store = draftStores.get(key);
  if (!store) {
    store = createAttachmentStore();
    draftStores.set(key, store);
  }
  return store;
}

// Called on logout so the next user of this tab never sees someone else's files.
export function clearDraftAttachments() {
  draftStores.forEach((store) => {
    store.get().forEach(revokePreview);
    store.update(() => []);
  });
  draftStores.clear();
}
