function revokePreview(attachment) {
  if (attachment?.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(attachment.previewUrl);
  if (attachment?.originalPreviewUrl?.startsWith("blob:") && attachment.originalPreviewUrl !== attachment.previewUrl) {
    URL.revokeObjectURL(attachment.originalPreviewUrl);
  }
}

// Holds a composer's pending attachments outside React, so an upload can finish
// and be recorded even after the composer that started it has unmounted.
export function createAttachmentStore() {
  let attachments = [];
  let error: string | null = null;
  let disposed = false;
  let submitting = false;
  const listeners = new Set<() => void>();
  const draftResetListeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());

  function replace(next) {
    if (disposed) return;
    attachments.forEach(revokePreview);
    attachments = next;
    error = null;
    notify();
  }

  function clear() {
    replace([]);
  }

  function remove(predicate) {
    if (disposed) return false;
    const next = attachments.filter((attachment) => {
      if (!predicate(attachment)) return true;
      revokePreview(attachment);
      return false;
    });
    if (next.length === attachments.length) return false;
    attachments = next;
    notify();
    return true;
  }

  return {
    get: () => attachments,
    getError: () => error,
    getSubmitting: () => submitting,
    beginSubmission() {
      if (disposed || submitting) return false;
      submitting = true;
      notify();
      return true;
    },
    endSubmission(message: string | null = null) {
      if (disposed) return;
      submitting = false;
      if (message) error = message;
      notify();
    },
    setError(message: string | null) {
      if (disposed || message === error) return;
      error = message;
      notify();
    },
    update(updater) {
      if (disposed) return;
      const next = updater(attachments);
      if (next === attachments) return;
      attachments = next;
      notify();
    },
    replace,
    clear,
    remove,
    // A submission can finish after navigation or after the user has added files.
    // Only remove the attachments that were actually submitted.
    finishSubmission(submitted, resetDraftText: () => boolean) {
      if (disposed) return;
      remove((attachment) => submitted.includes(attachment));
      if (resetDraftText()) draftResetListeners.forEach((listener) => listener());
      submitting = false;
      notify();
    },
    subscribeDraftReset(listener: () => void) {
      draftResetListeners.add(listener);
      return () => { draftResetListeners.delete(listener); };
    },
    dispose() {
      submitting = false;
      clear();
      disposed = true;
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
  draftStores.forEach((store) => store.dispose());
  draftStores.clear();
}
