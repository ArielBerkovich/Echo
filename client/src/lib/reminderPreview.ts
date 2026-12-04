import { notificationPreview } from "./notify.js";

// Bound previews by user-perceived characters, preserving combined emoji and
// accents. Truncation is explicit; the original message remains untouched.
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export function reminderPreview(value: unknown, limit = 160) {
  const text = notificationPreview(value, Number.MAX_SAFE_INTEGER);
  const characters = Array.from(segmenter.segment(text), part => part.segment);
  if (characters.length <= limit) return text;
  return characters.slice(0, Math.max(0, limit - 1)).join("").trimEnd() + "…";
}
