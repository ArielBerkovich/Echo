import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api } from "../api.js";
import { createAttachmentStore, draftAttachmentStore, revokePreview } from "./attachmentStore.js";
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
export function useAttachments({ captureScreenDrops, onError, draftKey = null }) {
  const [localStore] = useState(createAttachmentStore);
  const store = draftKey ? draftAttachmentStore(draftKey) : localStore;
  const pending = useSyncExternalStore(store.subscribe, store.get);
  const uploading = pending.some((attachment) => attachment.uploading);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const fileInputRef = useRef(null);
  const dragDepthRef = useRef(0);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => () => localStore.get().forEach(revokePreview), [localStore]);

  const stageFiles = useCallback(async (files) => {
    if (!files.length) return;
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
    try {
      const [dimensions, { attachments }] = await Promise.all([
        Promise.all(files.map(readImageSize)),
        api.uploadFiles(files),
      ]);
      const uploaded = new Map(staged.map((attachment, index) => [
        attachment.tempId,
        {
          ...(attachments[index] || {}),
          width: dimensions[index]?.width,
          height: dimensions[index]?.height,
          previewUrl: attachment.previewUrl,
          tempId: attachment.tempId,
        },
      ]));
      store.update((previous) => previous.map((attachment) => uploaded.get(attachment.tempId) || attachment));
    } catch (error) {
      staged.forEach(revokePreview);
      const failedIds = new Set(staged.map(({ tempId }) => tempId));
      store.update((previous) => previous.filter(({ tempId }) => !failedIds.has(tempId)));
      onErrorRef.current?.(error.message);
    }
  }, [store]);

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
    store.update((previous) => {
      revokePreview(previous.find((attachment) => attachment.key === key));
      return previous.filter((attachment) => attachment.key !== key);
    });
  }, [store]);

  const clearAttachments = useCallback(() => {
    store.update((previous) => {
      previous.forEach(revokePreview);
      return [];
    });
  }, [store]);

  const replacePending = useCallback((attachments = []) => {
    store.update((previous) => {
      previous.forEach(revokePreview);
      return attachments.map((attachment) => ({
        ...attachment,
        tempId: attachment.tempId || attachment.key,
      }));
    });
  }, [store]);

  const editPending = useCallback(async (key, file) => {
    if (!file?.type.startsWith("image/")) return false;
    const sizeError = uploadSizeError([file]);
    if (sizeError) {
      onErrorRef.current?.(sizeError);
      return false;
    }
    const current = store.get().find((attachment) => attachment.key === key);
    if (!current) return false;
    onErrorRef.current?.(null);
    const setEditing = (uploading) => store.update((previous) => previous.map((attachment) => (
      attachment.key === key ? { ...attachment, uploading } : attachment
    )));
    setEditing(true);
    try {
      const [dimensions, { attachments }] = await Promise.all([
        readImageSize(file),
        api.uploadFiles([file]),
      ]);
      const previewUrl = URL.createObjectURL(file);
      store.update((previous) => previous.map((attachment) => {
        if (attachment.key !== key) return attachment;
        const originalPreviewUrl = attachment.originalPreviewUrl || attachment.previewUrl;
        const originalUrl = attachment.originalUrl || attachment.url;
        if (attachment.previewUrl?.startsWith("blob:") && attachment.previewUrl !== originalPreviewUrl) {
          URL.revokeObjectURL(attachment.previewUrl);
        }
        return {
          ...(attachments[0] || {}),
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
      setEditing(false);
      onErrorRef.current?.(error.message);
      return false;
    }
  }, [store]);

  return {
    pending,
    uploading,
    draggingFiles,
    fileInputRef,
    stageFiles,
    onPickFiles,
    removePending,
    clearAttachments,
    replacePending,
    editPending,
  };
}
