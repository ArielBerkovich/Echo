import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api } from "../api.js";
import { createAttachmentStore, draftAttachmentStore } from "./attachmentStore.js";
import { uploadSizeError } from "./uploads.js";

export const MAX_MESSAGE_ATTACHMENTS = 10;

function readImageSize(file) {
  return new Promise((resolve) => {
    if (!file.type.startsWith("image/")) return resolve(null);
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
      URL.revokeObjectURL(url);
    };
    image.onerror = () => {
      resolve(null);
      URL.revokeObjectURL(url);
    };
    image.src = url;
  });
}

function createPendingAttachment(file) {
  const isImage = file.type.startsWith("image/");
  const tempId = crypto.randomUUID();
  return {
    key: tempId,
    tempId,
    name: file.name,
    size: file.size,
    contentType: file.type || "application/octet-stream",
    isImage,
    previewUrl: isImage ? URL.createObjectURL(file) : null,
    uploading: true,
  };
}

// With a draftKey, attachments belong to that conversation's draft and outlive
// this composer. Without one, they are discarded when the composer unmounts.
export function useAttachments({ captureScreenDrops, onError, draftKey = null, editKey = null }) {
  const localStore = useMemo(createAttachmentStore, [editKey]);
  const store = draftKey ? draftAttachmentStore(draftKey) : localStore;
  const pending = useSyncExternalStore(store.subscribe, store.get);
  const draftError = useSyncExternalStore(store.subscribe, store.getError);
  const submitting = useSyncExternalStore(store.subscribe, store.getSubmitting);
  const uploading = pending.some((attachment) => attachment.uploading);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const fileInputRef = useRef(null);
  const dragDepthRef = useRef(0);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!draftError) return;
    onErrorRef.current?.(draftError);
    store.setError(null);
  }, [store, draftError]);

  useEffect(() => localStore.clear, [localStore]);

  const upload = useCallback(async (files, staged) => {
    const ids = new Map(staged.map((item, index) => [item.tempId, index]));
    try {
      const [dimensions, { attachments }] = await Promise.all([
        Promise.all(files.map(readImageSize)),
        api.uploadFiles(files, (progress) => {
          store.update((previous) => previous.map((item) =>
            ids.has(item.tempId) ? { ...item, progress } : item));
        }),
      ]);
      if (!Array.isArray(attachments) || attachments.length !== staged.length || attachments.some((attachment) => !attachment?.key)) {
        throw new Error("Upload returned incomplete attachments");
      }
      const uploaded = new Map(staged.map((attachment, index) => [
        attachment.tempId,
        {
          ...attachments[index],
          width: dimensions[index]?.width,
          height: dimensions[index]?.height,
          previewUrl: attachment.previewUrl,
          tempId: attachment.tempId,
        },
      ]));
      store.update((previous) => previous.map((attachment) => uploaded.get(attachment.tempId) || attachment));
    } catch (error) {
      if (!store.get().some((item) => ids.has(item.tempId))) return;
      store.update((previous) => previous.map((item) => {
        const index = ids.get(item.tempId);
        return index === undefined ? item : { ...item, uploading: false, failedFile: files[index] };
      }));
      store.setError(error.message);
    }
  }, [store]);

  const stageFiles = useCallback(async (files) => {
    if (!files.length) return;
    store.setError(null);
    onErrorRef.current?.(null);
    const available = MAX_MESSAGE_ATTACHMENTS - store.get().length;
    if (files.length > available) {
      onErrorRef.current?.(`A message can have up to ${MAX_MESSAGE_ATTACHMENTS} attachments`);
      return;
    }
    const sizeError = uploadSizeError(files);
    if (sizeError) return onErrorRef.current?.(sizeError);

    const staged = files.map(createPendingAttachment);
    store.update((previous) => [...previous, ...staged]);
    await upload(files, staged);
  }, [store, upload]);

  function retryUpload(attachment) {
    if (!attachment.failedFile || !store.get().includes(attachment)) return;
    const next = { ...attachment, failedFile: null, uploading: true, progress: 0 };
    store.update((previous) => previous.map((item) => item === attachment ? next : item));
    onErrorRef.current?.(null);
    return upload([attachment.failedFile], [next]);
  }

  useEffect(() => {
    if (!captureScreenDrops) {
      dragDepthRef.current = 0;
      setDraggingFiles(false);
      return undefined;
    }

    const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");
    const clearDrag = () => {
      dragDepthRef.current = 0;
      setDraggingFiles(false);
    };
    const onDragEnter = (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setDraggingFiles(true);
    };
    const onDragOver = (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    };
    const onDragLeave = (event) => {
      if (!hasFiles(event) || dragDepthRef.current === 0) return;
      event.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDraggingFiles(false);
    };
    const onDrop = (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      const files = Array.from(event.dataTransfer.files || []);
      clearDrag();
      stageFiles(files);
    };

    window.addEventListener("dragenter", onDragEnter, true);
    window.addEventListener("dragover", onDragOver, true);
    window.addEventListener("dragleave", onDragLeave, true);
    window.addEventListener("drop", onDrop, true);
    window.addEventListener("dragend", clearDrag, true);
    return () => {
      dragDepthRef.current = 0;
      window.removeEventListener("dragenter", onDragEnter, true);
      window.removeEventListener("dragover", onDragOver, true);
      window.removeEventListener("dragleave", onDragLeave, true);
      window.removeEventListener("drop", onDrop, true);
      window.removeEventListener("dragend", clearDrag, true);
    };
  }, [captureScreenDrops, stageFiles]);

  const onPickFiles = useCallback((event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    stageFiles(files);
  }, [stageFiles]);

  const removePending = useCallback((key) => {
    const failed = store.get().some((item) => item.key === key && item.failedFile);
    store.remove((attachment) => attachment.key === key);
    if (failed && !store.get().some((item) => item.failedFile)) onErrorRef.current?.(null);
  }, [store]);

  const replacePending = useCallback((attachments = []) => {
    store.replace(attachments.map((attachment) => ({
      ...attachment,
      tempId: crypto.randomUUID(),
    })));
  }, [store]);

  const editPending = useCallback(async (key, file) => {
    if (!file?.type.startsWith("image/")) return false;
    const sizeError = uploadSizeError([file]);
    if (sizeError) {
      onErrorRef.current?.(sizeError);
      return false;
    }
    const current = store.get().find((attachment) => attachment.key === key);
    if (!current || current.uploading) return false;
    onErrorRef.current?.(null);
    const editing = { ...current, uploading: true };
    store.update((previous) => previous.map((attachment) => attachment === current ? editing : attachment));
    try {
      const [dimensions, { attachments }] = await Promise.all([
        readImageSize(file),
        api.uploadFiles([file]),
      ]);
      if (!Array.isArray(attachments) || attachments.length !== 1 || !attachments[0]?.key) throw new Error("Upload returned incomplete attachments");
      if (!store.get().includes(editing)) return false;
      const previewUrl = URL.createObjectURL(file);
      store.update((previous) => previous.map((attachment) => {
        if (attachment !== editing) return attachment;
        const originalPreviewUrl = attachment.originalPreviewUrl || attachment.previewUrl;
        const originalUrl = attachment.originalUrl || attachment.url;
        if (attachment.previewUrl?.startsWith("blob:") && attachment.previewUrl !== originalPreviewUrl) {
          URL.revokeObjectURL(attachment.previewUrl);
        }
        return {
          ...attachments[0],
          width: dimensions?.width,
          height: dimensions?.height,
          name: file.name,
          size: file.size,
          contentType: file.type,
          isImage: true,
          previewUrl,
          originalPreviewUrl,
          originalUrl,
          tempId: attachment.tempId,
        };
      }));
      return true;
    } catch (error) {
      if (store.get().includes(editing)) {
        store.update((previous) => previous.map((attachment) => attachment === editing ? current : attachment));
        store.setError(error.message);
      }
      return false;
    }
  }, [store]);

  return {
    pending,
    uploading,
    submitting,
    draggingFiles,
    fileInputRef,
    stageFiles,
    retryUpload,
    onPickFiles,
    removePending,
    clearAttachments: store.clear,
    beginSubmission: store.beginSubmission,
    endSubmission: store.endSubmission,
    finishSubmission: store.finishSubmission,
    subscribeDraftReset: store.subscribeDraftReset,
    replacePending,
    editPending,
  };
}
