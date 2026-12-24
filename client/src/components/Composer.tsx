import { pastedWindowsPath, windowsPathFromHref, windowsPathHref, WINDOWS_PATH_PROTOCOL } from "../lib/windowsPathLink.js";
import { Suspense, forwardRef, lazy, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EditorContent, useEditor } from "@tiptap/react";
import { useQuery } from "@tanstack/react-query";
import { Node } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import { api } from "../api.js";
import { queryKeys } from "../lib/queryClient.js";
import { languageDirection } from "../lib/languages.js";
import { getSocket } from "../socket.js";
import { htmlToMarkdown } from "../htmlToMarkdown.js";
import { markdownTextToComposerHtml } from "../markdownPaste.js";
import RephraseControl from "./RephraseControl.js";
import { formatSize } from "../lib/format.js";
import { formatDateTime, interfaceLocale } from "../lib/time.js";
import { readString, writeString } from "../lib/storage.js";
import { useAttachments } from "../lib/useAttachments.js";
import { useAuthUrl, useAuthUrls } from "../lib/useAuthUrl.js";
import { buildQuoteMarkdown } from "../lib/quote.js";
import {
  LARGE_PASTE_CHARACTERS,
  MAX_MESSAGE_CHARACTERS,
  MAX_PASTE_ATTACHMENT_BYTES,
  createPasteAttachment,
  pasteByteLength,
} from "../lib/pasteAttachment.js";
import Avatar from "./Avatar.js";
import EmojiPicker from "./EmojiPicker.js";
import Modal, { ModalActions } from "./Modal.js";
import { useMentionGate } from "../lib/useMentionGate.js";
import { useI18n } from "../lib/i18n.js";
import { MENTION_QUERY_RE, peopleSearchSuggestions } from "../lib/mentions.js";
import { workItemLabel, workItemTypeEmoji } from "../lib/workItemText.js";
import { CalendarClock, ChartNoAxesColumnIncreasing, ChevronRight, FileIcon, LayoutPanelTop, Paperclip, Pencil, X } from "lucide-react";
import {
  LinkIcon, OrderedListIcon, BulletListIcon, QuoteIcon, CodeIcon, CodeBlockIcon, MarkdownIcon,
  PlusIcon, SmileyIcon, SendIcon,
} from "./ComposerIcons.js";

const SCHEDULE_PRESETS = [
  { label: "in30Minutes", getWhen: () => new Date(Date.now() + 30 * 60 * 1000) },
  { label: "inOneHour", getWhen: () => new Date(Date.now() + 60 * 60 * 1000) },
  { label: "tomorrowAtNine", getWhen: tomorrow9am },
];

const ImageEditorModal = lazy(() => import("./ImageEditorModal"));

const MAX_SURVEY_OPTION_CHARACTERS = 80;
const MENTION_POPUP_WIDTH = 320;
const MODAL_MENTION_POPUP_HEIGHT = 180;
const RTL_TEXT_RE = /[\u0590-\u08ff]/;
const LTR_TEXT_RE = /[A-Za-z\u00c0-\u02af]/;

function firstStrongDirection(text, fallback = "ltr") {
  for (const character of text || "") {
    if (RTL_TEXT_RE.test(character)) return "rtl";
    if (LTR_TEXT_RE.test(character)) return "ltr";
  }
  return fallback;
}

// Quotes remain one visual unit. In the Hebrew interface, a Hebrew author or
// quoted line anchors that unit to the RTL edge even when another line is
// English; all-English quotes stay LTR.
function quoteContainerDirection(text, fallback = "ltr") {
  return RTL_TEXT_RE.test(text || "") ? "rtl" : firstStrongDirection(text, fallback);
}

const directionTokens = "[data-user-mention], [data-group-mention], [data-channel-mention], [data-custom-emoji]";

function directionText(element) {
  if (!element) return "";
  if (!element.querySelector(directionTokens)) return element.textContent || "";
  // Skip atomic tokens without cloning the editor or mutating its live DOM.
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === window.Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      return (node as Element).matches(directionTokens) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    },
  });
  let text = "";
  while (walker.nextNode()) text += walker.currentNode.nodeValue;
  return text;
}

function editorDirection(currentEditor) {
  let text = "";
  currentEditor.state.selection.$from.parent.descendants((node) => {
    if (["userMention", "groupMention", "channelMention", "customEmoji"].includes(node.type.name)) return false;
    if (node.isText) text += node.text;
    return true;
  });
  const meaningfulText = text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  if (!meaningfulText) return null;
  return firstStrongDirection(
    text,
    document.documentElement.dataset.interfaceDirection === "rtl" ? "rtl" : "ltr"
  );
}

function tomorrow9am() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d;
}

function draftStorageKey(channelId, parentId) {
  return parentId ? `echo.composer-draft.v1.${channelId}.thread.${parentId}` : `echo.composer-draft.v1.${channelId}`;
}

function composerContent(body) {
  const html = markdownTextToComposerHtml(body || "");
  if (!html) return "<p></p>";
  return /^<(p|ul|ol|blockquote|pre|h[1-3]|hr)\b/i.test(html.trim())
    ? html
    : `<p>${html}</p>`;
}

// Marked returns blockquote HTML for the body-only Markdown generated by
// buildQuoteMarkdown. Keeping this small wrapper centralizes quote insertion.
function quoteComposerHtml(message, attributionTemplate) {
  return markdownTextToComposerHtml(buildQuoteMarkdown(message, attributionTemplate));
}

function formatScheduleTime(date) {
  return date.toLocaleString(interfaceLocale(), {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

const CustomEmoji = Node.create({
  name: "customEmoji",
  inline: true,
  group: "inline",
  atom: true,
  selectable: false,
  addAttributes() {
    return {
      name: { default: "" },
      src: { default: "" },
    };
  },
  parseHTML() {
    return [{ tag: 'img[data-custom-emoji="true"]' }];
  },
  renderHTML({ node }) {
    return ["img", {
      class: "custom-emoji",
      "data-custom-emoji": "true",
      src: node.attrs.src,
      alt: `:${node.attrs.name}:`,
      draggable: "false",
    }];
  },
});

// The token is what the server resolves for delivery; the label is what the
// author sees and edits. Keeping both on an atomic node prevents opaque IDs
// from leaking into the composer while avoiding name-collision ambiguity.
const GroupMention = Node.create({
  name: "groupMention",
  inline: true,
  group: "inline",
  atom: true,
  selectable: false,
  addAttributes() {
    return {
      token: { default: "" },
      label: { default: "" },
    };
  },
  parseHTML() {
    return [{
      tag: "span[data-group-mention]",
      getAttrs: (element) => ({
        token: element.getAttribute("data-group-mention") || "",
        label: element.getAttribute("data-group-label") || element.textContent?.replace(/^@/, "") || "",
      }),
    }];
  },
  renderHTML({ node }) {
    return ["span", {
      class: "composer-group-mention",
      "data-group-mention": node.attrs.token,
      "data-group-label": node.attrs.label,
      dir: "ltr",
      contenteditable: "false",
    }, `@${node.attrs.label}`];
  },
  renderText({ node }) {
    return `@${node.attrs.label}`;
  },
});

const UserMention = Node.create({
  name: "userMention", inline: true, group: "inline", atom: true, selectable: false,
  addAttributes() { return { username: { default: "" }, label: { default: "" } }; },
  parseHTML() { return [{ tag: "span[data-user-mention]" }]; },
  renderHTML({ node }) {
    const broadcast = node.attrs.username.toLowerCase() === "everyone";
    return ["span", {
      class: `composer-user-mention${broadcast ? " mention--broadcast" : ""}`,
      "data-user-mention": node.attrs.username,
      contenteditable: "false",
    }, ["bdi", {}, `${broadcast ? "📣 " : ""}@${node.attrs.label || node.attrs.username}`]];
  },
  renderText({ node }) { return `@${node.attrs.username}`; },
});

const ChannelMention = Node.create({
  name: "channelMention", inline: true, group: "inline", atom: true, selectable: false,
  addAttributes() { return { channelId: { default: "" }, name: { default: "" } }; },
  parseHTML() { return [{ tag: "span[data-channel-mention]" }]; },
  renderHTML({ node }) { return ["span", { class: "composer-channel-mention", "data-channel-mention": node.attrs.name, "data-channel-id": node.attrs.channelId, dir: "ltr", contenteditable: "false" }, `#${node.attrs.name}`]; },
  renderText({ node }) { return `#${node.attrs.name}`; },
});

// A source block lets people write Markdown without the rich-text composer
// interpreting pasted syntax before the message is sent.
const MarkdownSection = Node.create({
  name: "markdownSection",
  priority: 101,
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  parseHTML() {
    return [{ tag: "pre[data-markdown-section]", preserveWhitespace: "full" }];
  },
  renderHTML() {
    return ["pre", { class: "composer-markdown-section", "data-markdown-section": "true" }, ["code", 0]];
  },
});

function deliveryMarkdown(currentEditor) {
  const html = currentEditor.getHTML();
  if (typeof document === "undefined") return htmlToMarkdown(html);
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll("[data-group-mention]").forEach((element) => {
    element.textContent = element.getAttribute("data-group-mention") || element.textContent;
  });
  return htmlToMarkdown(template.innerHTML);
}

function hasSendableContent(currentEditor) {
  if (!currentEditor) return false;
  if (currentEditor.getText().trim().length > 0) return true;
  let hasCustomEmoji = false;
  currentEditor.state.doc.descendants((node) => {
    if (node.type.name === "customEmoji") hasCustomEmoji = true;
  });
  return hasCustomEmoji;
}

// Rich-text message composer: @mention autocomplete, a formatting toolbar,
// emoji, and file attachments. Owns all of its own editor state — mount it with
// a `key={channel.id}` so switching channels yields a fresh, empty composer.
async function findMentionChannels(query) {
  const { channels } = await api.findMentionChannels(query);
  return channels || [];
}

const Composer = forwardRef(function Composer({ channel, sendChannel = null, parentId = null, formattingStorageKey = "echo.composer.formatting", alsoSendToChannel = false, onAlsoSendToChannelChange, users = [], channels = [], onFindChannels = findMentionChannels, customEmojis = [], onAddCustomEmoji, onError, onToast, onChannelUpdated, onSent, onSend, initialContent = null, sendDisabled = false, allowEmptySend = false, sendAriaLabel, sendTitle, sendTestId, onDraftChange, onEditSave, onEditCancel, editing = null, placeholder: customPlaceholder, mode = "light", captureScreenDrops = false, showSchedule = true, showSend = true, showAttachments = true, submitOnEnter = false, disabled = false }, ref) {
  const { language, t } = useI18n();
  const direction = languageDirection(language);
  // Keep custom-emoji blob URLs alive for the full composer lifetime. The
  // picker unmounts immediately after a selection, so its URLs cannot safely
  // be used by an emoji node inserted into this editor.
  const customEmojiUrls = useAuthUrls(customEmojis.map((emoji) => emoji.url));
  const isThread = !!parentId; // a thread reply composer (hides channel-level scheduling)
  const draftKey = showAttachments || !isThread ? draftStorageKey(channel.id, parentId) : null;
  const [mention, setMention] = useState(null); // { trigger, query, from, to } or null
  const composerRef = useRef(null);
  const directionRevision = useRef(0);
  const composerMountedRef = useRef(false);
  useLayoutEffect(() => {
    composerMountedRef.current = true;
    return () => {
      composerMountedRef.current = false;
    };
  }, []);
  const mentionPopupRef = useRef(null);
  const [mentionPopupPosition, setMentionPopupPosition] = useState(null);
  const [catalogChannels, setCatalogChannels] = useState([]);
  const [workItemPreview, setWorkItemPreview] = useState(null);
  const { data: workspaceSettings } = useQuery({
    queryKey: ["workspace", "settings"],
    queryFn: async () => (await api.getWorkspace()).workspace || {},
  });
  const workItemsEnabled = !!workspaceSettings?.azureWorkItems?.enabled;
  const [activeSuggestionId, setActiveSuggestionId] = useState<string | null>(null);
  const activeMentionItemRef = useRef(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [showFormatting, setShowFormatting] = useState(() => readString(formattingStorageKey) === "true");
  function toggleFormatting() {
    setShowFormatting(!showFormatting);
    writeString(formattingStorageKey, String(!showFormatting));
  }
  const [linkDraft, setLinkDraft] = useState(null); // { text, url } for the link dialog
  // Guards sends that @-mention non-members of a private channel.
  const { gate, mentionModal } = useMentionGate({ channel, users, onChannelUpdated });
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  useEffect(() => {
    if (!mention || mention.trigger !== "#" || !onFindChannels) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => onFindChannels(mention.query).then((found) => {
      if (!cancelled) setCatalogChannels(found || []);
    }).catch(() => {}), 180);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [mention, onFindChannels]);
  useEffect(() => {
    const query = String(mention?.query || "");
    if (!workItemsEnabled || mention?.trigger !== "#" || !/^\d{1,10}$/.test(query)) {
      setWorkItemPreview(null);
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      api.resolveAzureWorkItems([query]).then(({ items }) => {
        if (!cancelled) {
          const item = items?.[query];
          setWorkItemPreview(item ? { ...item, id: `work-item-${query}`, workItemId: query, workItemTag: true } : null);
        }
      }).catch(() => { if (!cancelled) setWorkItemPreview(null); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [mention?.query, mention?.trigger, workItemsEnabled]);
  useEffect(() => {
    if (!mention) return undefined;
    const dismissOutside = (event) => {
      if (!composerRef.current?.contains(event.target)) setMention(null);
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, [mention]);
  const [sendMenuOpen, setSendMenuOpen] = useState(false); // "Send options" popover
  const [scheduleAt, setScheduleAt] = useState(null); // datetime-local string while the schedule dialog is open
  const [scheduleError, setScheduleError] = useState(null); // validation/API error for the custom schedule dialog
  const [scheduledMsgs, setScheduledMsgs] = useState([]); // pending scheduled messages for this channel
  const [showScheduled, setShowScheduled] = useState(false); // manage-scheduled modal
  const [editingSched, setEditingSched] = useState(null); // { id, body, at } being edited
  const [undoScheduled, setUndoScheduled] = useState(null); // canceled message available to restore
  const [surveyDraft, setSurveyDraft] = useState(null);
  const [retroDraft, setRetroDraft] = useState(null);
  const surveyOptionsListRef = useRef(null);
  const emojiToggleRef = useRef(null);
  const [pathSuggestion, setPathSuggestion] = useState(null);
  const [pastePrompt, setPastePrompt] = useState(null); // { text, byteLength, tooLong, tooLarge }
  const [pasteBlockedNotice, setPasteBlockedNotice] = useState(null);
  const [editorState, setEditorState] = useState({
    canSend: false,
    bold: false,
    italic: false,
    strikethrough: false,
    ul: false,
    ol: false,
    blockquote: false,
    code: false,
    codeBlock: false,
    markdownSection: false,
  });
  const mentionQueryIsRtl = !!mention && (
    mention.baseDirection === "rtl"
  );
  const mentionAtEmptyParagraphStart = !!mention && !mention.inline && !mention.query;
  const duplicateSurveyOptionCount = surveyDraft
    ? surveyDraft.options.filter((option, index, options) => {
      const normalized = option.trim().toLowerCase();
      return normalized && options.slice(0, index).some((candidate) => candidate.trim().toLowerCase() === normalized);
    }).length
    : 0;

  useEffect(() => {
    if (!surveyDraft) return;
    const list = surveyOptionsListRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [surveyDraft?.options.length, duplicateSurveyOptionCount]);

  useEffect(() => {
    if (!undoScheduled) return undefined;
    const timer = setTimeout(() => setUndoScheduled(null), 6000);
    return () => clearTimeout(timer);
  }, [undoScheduled]);

  useEffect(() => {
    if (!pastePrompt) return undefined;
    const handlePastePromptKeyDown = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      clearPastePrompt();
    };
    window.addEventListener("keydown", handlePastePromptKeyDown);
    return () => window.removeEventListener("keydown", handlePastePromptKeyDown);
  }, [pastePrompt]);

  const keyDownHandlerRef = useRef(null);
  const textInputHandlerRef = useRef(null);
  const pasteHandlerRef = useRef(null);
  const draftReadyRef = useRef(false);
  const typingActiveRef = useRef(false); // are we currently flagged as typing?
  const typingStopRef = useRef(null); // timer that clears the typing flag
  const {
    pending,
    uploading,
    submitting,
    draggingFiles,
    fileInputRef,
    stageFiles,
    retryUpload,
    onPickFiles,
    removePending,
    clearAttachments,
    beginSubmission,
    endSubmission,
    finishSubmission,
    subscribeDraftReset,
    replacePending,
    editPending,
  } = useAttachments({
    captureScreenDrops,
    onError,
    // Message edits stage their own attachments, leaving the unsent draft alone.
    draftKey: showAttachments && !editing ? draftKey : null,
    editKey: editing?.id,
  });
  const busy = uploading || submitting || pending.some((item) => item.failedFile);
  const [imageToEdit, setImageToEdit] = useState(null);
  const replacePendingRef = useRef(replacePending);
  useLayoutEffect(() => {
    replacePendingRef.current = replacePending;
    return () => { replacePendingRef.current = null; };
  }, [replacePending]);

  const isDm = channel.type === "dm";
  const isGroupDm = isDm && (
    (channel.members || []).length > 2 ||
    (channel.participants || []).length > 2
  );
  const targetChannelId = sendChannel?.id || channel.id;
  const scheduledTargetLabel = t(isDm ? "thisConversation" : "thisChannel");
  const dmPlaceholder = t("messageToPerson").replace("{name}", `\u2068${channel.dmName}\u2069`);
  const placeholder = customPlaceholder || (isThread
    ? t("replyToThread")
      : isDm
      ? isGroupDm ? `${t("message")}…` : dmPlaceholder
      : direction === "rtl"
        ? `${t("message")} ב־\u2066#${channel.name}\u2069`
        : `${t("message")} #${channel.name}`);

  // Share the lightweight directory across channel and thread pickers.
  const { data: groups = [] } = useQuery({
    queryKey: queryKeys.mentionGroups,
    queryFn: async () => (await api.listMentionGroups()).groups || [],
    enabled: !isDm && mention?.trigger === "@",
  });
  const editor = useEditor({
    editable: !disabled,
    // Rich text is created through the toolbar. Raw Markdown shortcuts such
    // as `# ` should remain literal unless the user is in a Markdown section.
    enableInputRules: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        trailingNode: false,
        link: { protocols: [WINDOWS_PATH_PROTOCOL], openOnClick: false },
      }),
      CustomEmoji,
      GroupMention,
      UserMention,
      ChannelMention,
      MarkdownSection,
      Placeholder.configure({ placeholder }),
    ],
    editorProps: {
      attributes: {
        class: "composer-editor",
        "data-testid": "composer-editor",
        "data-placeholder": placeholder,
        role: "textbox",
        "aria-multiline": "true",
        dir: direction,
      },
      handleKeyDown: (_view, event) => {
        keyDownHandlerRef.current?.(event);
        return event.defaultPrevented;
      },
      handleTextInput: (_view, _from, _to, text) => textInputHandlerRef.current?.(text) || false,
      handlePaste: (_view, event) => {
        pasteHandlerRef.current?.(event);
        return event.defaultPrevented;
      },
    },
    onCreate: ({ editor: currentEditor }) => {
      if (composerMountedRef.current && !currentEditor.isDestroyed) syncEditorState(currentEditor);
    },
    onUpdate: ({ editor: currentEditor }) => {
      setPathSuggestion(null);
      syncEditorState(currentEditor);
    },
    onBlur: () => setMention(null),
    onSelectionUpdate: ({ editor: currentEditor }) => {
      syncParagraphDirections(currentEditor);
      syncMentionContext(currentEditor);
      setEditorState(readEditorState(currentEditor));
    },
  }, [channel.id, parentId, placeholder]);
  useImperativeHandle(ref, () => ({
    focus() {
      if (!editor || editor.isDestroyed) return;
      editor.commands.focus();
    },
    quoteMessage(message) {
      if (!editor || editor.isDestroyed || editing) return;
      // Keep a real, addressable paragraph after the quote. ProseMirror drops
      // a completely empty trailing paragraph while normalizing the inserted
      // HTML, which makes the first reply character land in the quote and
      // serializes the attribution/body with the reply on the same line.
      const html = quoteComposerHtml(message, t("quoteAttribution"));
      // `insertContent` retains the selection at the start of its first block
      // when a fresh RTL composer has not yet established a text direction.
      // Put the caret in the empty paragraph after the quote explicitly so the
      // first keystroke is a reply, not text inserted before the attribution.
      editor.chain().focus().insertContent(html).run();
      editor.chain().focus().insertContentAt(editor.state.doc.content.size, { type: "paragraph" }).run();
      const fallback = document.documentElement.dataset.interfaceDirection === "rtl" ? "rtl" : "ltr";
      const author = message?.author?.displayName || message?.author?.username || "Someone";
      const quoteDirection = quoteContainerDirection(`${author} ${String(message?.body || "")}`, fallback);
      // Do not rely on the visual direction when resolving "end". In an RTL
      // document Tiptap can resolve that to the quote's last text block, so
      // the first typed character is inserted into the blockquote. The
      // document-end text selection always targets the trailing reply
      // paragraph, regardless of bidi layout.
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.atEnd(editor.state.doc)));
      syncParagraphDirections(editor);
      editor.view.dom.dataset.quoteDirection = quoteDirection;
      editor.view.dom.dataset.quoteReplyDirection = quoteDirection;
      const insertedQuote = editor.view.dom.querySelector("blockquote");
      if (insertedQuote) {
        insertedQuote.setAttribute("dir", quoteDirection);
        insertedQuote.style.direction = quoteDirection;
      }
      editor.view.focus();
    },
  }), [editor, editing]);
  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [disabled, editor]);
  useEffect(() => {
    if (!editor) return undefined;
    const handleInput = () => syncParagraphDirections(editor);
    let dom;
    try {
      dom = editor.view.dom;
    } catch {
      return undefined;
    }
    dom.addEventListener("input", handleInput);
    return () => dom.removeEventListener("input", handleInput);
  }, [editor]);
  useLayoutEffect(() => {
    if (editor && !editor.isDestroyed) syncParagraphDirections(editor);
  }, [editor, editorState]);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (!editing) {
      const draft = draftKey ? readString(draftKey, "") : "";
      editor.commands.setContent(initialContent !== null ? composerContent(initialContent) : draft ? composerContent(draft) : "<p></p>", false);
      setEditorState((current) => ({
        ...current,
        canSend: hasSendableContent(editor),
      }));
      draftReadyRef.current = true;
      return;
    }

    draftReadyRef.current = false;
    editor.commands.setContent(composerContent(editing.draft), false);
    replacePending(editing.attachments || []);
    requestAnimationFrame(() => {
      if (!editor.isDestroyed) editor.commands.focus("end");
    });
  }, [draftKey, editor, editing?.id, initialContent, replacePending]);
  useEffect(() => {
    if (!editor || editing) return;
    return subscribeDraftReset(() => {
      if (editor.isDestroyed) return;
      editor.commands.clearContent(true);
      setMention(null);
      setEmojiOpen(false);
    });
  }, [editor, editing?.id, subscribeDraftReset]);
  const { canSend = false, ...active } = editorState;

  // Tell others we're typing (throttled), and auto-clear after a short pause.
  function signalTyping() {
    if (!showSend) return;
    if (!typingActiveRef.current) {
      typingActiveRef.current = true;
      getSocket().emit("typing", { channelId: targetChannelId, typing: true });
    }
    clearTimeout(typingStopRef.current);
    typingStopRef.current = setTimeout(stopTyping, 2500);
  }
  function stopTyping() {
    clearTimeout(typingStopRef.current);
    if (typingActiveRef.current) {
      typingActiveRef.current = false;
      getSocket().emit("typing", { channelId: targetChannelId, typing: false });
    }
  }
  // Stop signalling when the composer unmounts (e.g. switching channels).
  useEffect(() => stopTyping, []);
  // A local mutation and its socket notification can arrive together.
  // Combine them and ignore responses superseded by a newer schedule.
  const scheduleRefresh = useRef<(() => void) | null>(null);
  function refreshScheduled() {
    scheduleRefresh.current?.();
  }
  useEffect(() => {
    if (isThread || !showSchedule || disabled) return;
    const socket = getSocket();
    let timer: number | undefined;
    let revision = 0;
    const refresh = () => {
      const current = ++revision;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        api.listScheduled(targetChannelId).then(({ scheduled }) => {
          if (current === revision) setScheduledMsgs(scheduled);
        }).catch(() => {});
      }, 50);
    };
    const onChange = ({ channelId }) => {
      if (channelId === targetChannelId) refresh();
    };
    scheduleRefresh.current = refresh;
    socket.on("scheduled:changed", onChange);
    socket.on("connect", refresh);
    refresh();
    return () => {
      revision++;
      window.clearTimeout(timer);
      scheduleRefresh.current = null;
      socket.off("scheduled:changed", onChange);
      socket.off("connect", refresh);
    };
  }, [targetChannelId, isThread, showSchedule, disabled]);

  const suggestions = useMemo(() => {
    if (!mention) return [];
    // Keep the trailing space in the lookup: it separates words in a display
    // name, and prevents `A B ` from falling back to exact `A B` results.
    const q = mention.query.toLowerCase();
    if (mention.trigger === "#") {
      const available = [...new Map([...channels, ...catalogChannels].map((item) => [item.id, item])).values()];
      const channelSuggestions = available
        .filter((item) => item.type === "public" || (item.type === "app" && item.appVisibility === "public"))
        .filter((item) => item.name.toLowerCase().includes(q))
        .slice(0, 8)
        .map((item) => ({ ...item, channelTag: true }));
      const workItem = workItemPreview && String(workItemPreview.workItemId) === mention.query ? workItemPreview : null;
      return [...(workItem ? [workItem] : []), ...channelSuggestions];
    }
    // @everyone broadcast option (channels only, not DMs).
    const specials = !isDm
      ? [
          { id: "__everyone", username: "everyone", displayName: "Notify everyone in this channel", broadcast: true },
        ].filter((s) => q === "" || s.username.startsWith(q))
      : [];
    const groupSuggestions = !isDm ? groups
      .filter((group) => group.name.toLowerCase().includes(q) || group.handle.toLowerCase().includes(q))
      .slice(0, 8)
      .map((group) => ({ ...group, username: `group.${group.provider}.${group.id}`, displayName: group.name, groupMention: true })) : [];
    const people = peopleSearchSuggestions(users, q);
    return [...specials, ...groupSuggestions, ...people];
  }, [mention, users, channels, catalogChannels, isDm, groups, workItemPreview]);

  // Group and channel results can arrive after the user navigated the list.
  // Keep their selection on the same recipient even when rows move.
  const activeIdx = activeSuggestionId === null ? 0 : suggestions.findIndex(item => item.id === activeSuggestionId);

  useLayoutEffect(() => {
    if (!mention || !editor) {
      setMentionPopupPosition(null);
      return undefined;
    }
    const updatePosition = () => {
      const composer = composerRef.current?.getBoundingClientRect();
      const popupWidth = Math.min(MENTION_POPUP_WIDTH, window.innerWidth - 16);
      const isRtl = mentionQueryIsRtl;
      const modal = composerRef.current?.closest(".modal");
      const placePopup = (anchorLeft, fallbackTop) => {
        const left = Math.max(8, Math.min(anchorLeft, window.innerWidth - popupWidth - 8));
        if (modal && composer) {
          // A modal has its own transformed stacking context. The popup is
          // portaled to body, so anchor it below the composer when possible;
          // placing it above can overlap the modal's recipient controls.
          const belowTop = composer.bottom + 8;
          const top = belowTop + MODAL_MENTION_POPUP_HEIGHT <= window.innerHeight - 8
            ? belowTop
            : Math.max(8, composer.top - MODAL_MENTION_POPUP_HEIGHT - 8);
          setMentionPopupPosition({ left, top });
          return;
        }
        const anchorTop = composer?.top ?? fallbackTop;
        setMentionPopupPosition({ left, bottom: Math.max(8, window.innerHeight - anchorTop + 8) });
      };

      try {
        const caret = editor.view.coordsAtPos(mention.to);
        // Keep the popup next to the active text. The paragraph direction
        // decides which edge follows the caret; clamp it to the viewport.
        const caretLeft = Number.isFinite(caret.left) ? caret.left : 8;
        const caretRight = Number.isFinite(caret.right) ? caret.right : caretLeft;
        const caretAnchor = mentionAtEmptyParagraphStart && composer
          ? (isRtl ? composer.right - popupWidth : composer.left)
          : (isRtl ? caretRight - popupWidth : caretLeft);
        placePopup(caretAnchor, caret.top);
      } catch {
        if (!composer) return;
        const left = mentionQueryIsRtl ? composer.right - popupWidth : composer.left;
        placePopup(left, composer.top);
      }
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [editor, mention, mentionAtEmptyParagraphStart, mentionQueryIsRtl, suggestions.length]);

  // The initial modal position uses a conservative estimate so the popup can
  // render before its size is known. Correct it from the actual rendered
  // height, which matters when many people/channels are suggested.
  useLayoutEffect(() => {
    if (!mention || !mentionPopupPosition?.top || !mentionPopupRef.current) return;
    const composer = composerRef.current?.getBoundingClientRect();
    if (!composer || !composerRef.current?.closest(".modal")) return;
    const popupHeight = mentionPopupRef.current.getBoundingClientRect().height;
    const belowTop = composer.bottom + 8;
    const top = belowTop + popupHeight <= window.innerHeight - 8
      ? belowTop
      : Math.max(8, composer.top - popupHeight - 8);
    if (Math.abs(mentionPopupPosition.top - top) > 1) {
      setMentionPopupPosition((current) => current ? { ...current, top } : current);
    }
  }, [mention, mentionPopupPosition, suggestions.length]);

  useEffect(() => {
    activeMentionItemRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, suggestions.length]);

  // ---- Tiptap editor integration ----

  function syncEditorState(currentEditor) {
    if (!currentEditor || currentEditor.isDestroyed) return;
    setEditorState(readEditorState(currentEditor));
    const direction = editorDirection(currentEditor);
    if (direction) currentEditor.view.dom.dataset.composerDirection = direction;
    else delete currentEditor.view.dom.dataset.composerDirection;
    syncParagraphDirections(currentEditor);
    hasSendableContent(currentEditor) ? signalTyping() : stopTyping();
    syncMentionContext(currentEditor);
    const draft = htmlToMarkdown(currentEditor.getHTML());
    onDraftChange?.(draft);
    if (draftReadyRef.current && !editing && draftKey) writeString(draftKey, draft.trim() ? draft : null);
  }

  // Resolve the editor and each paragraph from message text instead of
  // `dir="auto"`; boundary marks around mentions can bias browser direction
  // estimation away from the first strong character the user typed.
  function syncParagraphDirections(currentEditor) {
    const applyDirections = () => {
      if (currentEditor.isDestroyed) return;
      const fallback = document.documentElement.dataset.interfaceDirection === "rtl" ? "rtl" : "ltr";
      // A paragraph containing only numbers/punctuation has no strong
      // character for `dir="auto"` to resolve. Give the editor the interface
      // fallback in that neutral-only state so it starts on the expected side.
      const editorText = directionText(currentEditor.view.dom)
        .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
      // An LRM/RLM inserted at a mention boundary can make `dir="auto"`
      // resolve the whole editor from the interface direction instead of the
      // actual message text. Resolve the first strong character ourselves so
      // Hebrew after an English mention (and vice versa) keeps its direction.
      currentEditor.view.dom.setAttribute("dir", firstStrongDirection(editorText, fallback));
      currentEditor.view.dom.querySelectorAll("p").forEach((paragraph) => {
        const paragraphText = directionText(paragraph);
        if (!paragraphText.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim()) {
          paragraph.removeAttribute("dir");
          paragraph.style.removeProperty("direction");
          paragraph.style.removeProperty("text-align");
          return;
        }
        const direction = firstStrongDirection(paragraphText, fallback);
        if (paragraph.getAttribute("dir") !== direction) paragraph.setAttribute("dir", direction);
        if (paragraph.style.direction) paragraph.style.removeProperty("direction");
        if (direction === "ltr") {
          if (paragraph.style.textAlign !== "left") paragraph.style.textAlign = "left";
        } else if (paragraph.style.textAlign) {
          paragraph.style.removeProperty("text-align");
        }
      });
      // The quote rule is anchored with logical CSS properties. Give the
      // blockquote the direction of its body as well, otherwise an English
      // quote inside the RTL composer still positions its rule as RTL.
      const quotes = Array.from(currentEditor.view.dom.querySelectorAll("blockquote"));
      quotes.forEach((quote) => {
        const quoteText = directionText(quote);
        const direction = quoteContainerDirection(quoteText, fallback);
        if (quote.getAttribute("dir") !== direction) quote.setAttribute("dir", direction);
        if (quote.style.direction !== direction) quote.style.direction = direction;
      });
      // Persist the quote-container direction on the editor root because
      // ProseMirror can replace child-node attributes during an update.
      const lastQuote = quotes.at(-1);
      if (lastQuote) {
        currentEditor.view.dom.dataset.quoteDirection = quoteContainerDirection(directionText(lastQuote), fallback);
      } else {
        delete currentEditor.view.dom.dataset.quoteDirection;
      }
      // ProseMirror owns child-node attributes and may replace them during an
      // update. Store the direction of the empty reply paragraph on its
      // editor root instead, which stays stable while a quoted message is
      // inserted and the caret moves to the next line.
      const quoteReply = Array.from(currentEditor.view.dom.children).find((node) =>
        node.tagName === "P"
        && node.previousElementSibling?.tagName === "BLOCKQUOTE"
        && !directionText(node).trim());
      if (quoteReply) {
        const direction = currentEditor.view.dom.dataset.quoteDirection
          || firstStrongDirection(directionText(quoteReply.previousElementSibling), fallback);
        currentEditor.view.dom.dataset.quoteReplyDirection = direction;
      } else {
        delete currentEditor.view.dom.dataset.quoteReplyDirection;
      }
      // List markers follow the interface direction so the marker and text
      // stay together on the side selected by the first strong list character.
      currentEditor.view.dom.querySelectorAll("ul, ol").forEach((list) => {
        const listText = directionText(list);
        const hasStrongCharacter = RTL_TEXT_RE.test(listText) || LTR_TEXT_RE.test(listText);
        if (hasStrongCharacter) {
          if (list.getAttribute("dir") !== "auto") list.setAttribute("dir", "auto");
          list.style.removeProperty("direction");
        } else {
          if (list.getAttribute("dir") !== fallback) list.setAttribute("dir", fallback);
          if (list.style.getPropertyValue("direction") !== fallback
            || list.style.getPropertyPriority("direction") !== "important") {
            list.style.setProperty("direction", fallback, "important");
          }
        }
      });
    };
    applyDirections();
    // Input, selection and layout callbacks can all run for one keystroke.
    // Only the latest callback needs to recheck the resulting editor DOM.
    const revision = ++directionRevision.current;
    const recheck = () => {
      if (revision === directionRevision.current) applyDirections();
    };
    // Tiptap may finish replacing the paragraph DOM after onUpdate returns;
    // Repeat on successive frames because Tiptap can replace the paragraph
    // after the update callback, especially after an atomic mention insertion.
    requestAnimationFrame(() => {
      if (revision !== directionRevision.current) return;
      applyDirections();
      requestAnimationFrame(recheck);
    });
    window.setTimeout(recheck, 0);
    window.setTimeout(recheck, 50);
  }

  function readEditorState(currentEditor) {
    if (!currentEditor?.state?.doc) {
      return {
        canSend: false,
        bold: false,
        italic: false,
        strikethrough: false,
        ul: false,
        ol: false,
        blockquote: false,
        code: false,
        codeBlock: false,
        markdownSection: false,
      };
    }
    return {
      canSend: hasSendableContent(currentEditor),
      bold: currentEditor.isActive("bold"),
      italic: currentEditor.isActive("italic"),
      strikethrough: currentEditor.isActive("strike"),
      ul: currentEditor.isActive("bulletList"),
      ol: currentEditor.isActive("orderedList"),
      blockquote: currentEditor.isActive("blockquote"),
      code: currentEditor.isActive("code"),
      codeBlock: currentEditor.isActive("codeBlock"),
      markdownSection: currentEditor.isActive("markdownSection"),
    };
  }

  function syncMentionContext(currentEditor) {
    const { selection } = currentEditor.state;
    if (!selection.empty) return setMention(null);
    const { $from, from } = selection;
    // Treat soft line breaks as whitespace too. ProseMirror represents
    // Shift+Enter as a hard_break leaf; using a NUL leaf marker makes
    // `hello<br>@name` look like `hello@name`, so the mention trigger is lost.
    const before = $from.parent.textBetween(0, $from.parentOffset, "\n", "\n");
    const match = before.match(MENTION_QUERY_RE);
    if (!match) return setMention(null);
    setMention({
      trigger: match[1],
      query: match[2],
      inline: Boolean((match.index ?? 0) > 0 && before.slice(0, match.index).trim()),
      baseDirection: firstStrongDirection(
        before,
        document.documentElement.dataset.interfaceDirection === "rtl" ? "rtl" : "ltr"
      ),
      from: from - match[2].length - 1,
      to: from,
    });
    setActiveSuggestionId(null);
  }

  function handlePaste(e) {
    if (pastePrompt) {
      e.preventDefault();
      setPasteBlockedNotice(t("pasteBlockedBeforeMore"));
      return;
    }
    const images = Array.from(e.clipboardData?.items || [])
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (images.length > 0) {
      e.preventDefault();
      stageFiles(images);
      return;
    }

    const text = e.clipboardData?.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    const byteLength = pasteByteLength(text);
    if (byteLength > MAX_PASTE_ATTACHMENT_BYTES) {
      setPasteBlockedNotice(null);
      setPastePrompt({ text, byteLength, tooLarge: true });
      return;
    }
    if (text.length > LARGE_PASTE_CHARACTERS) {
      setPasteBlockedNotice(null);
      setPastePrompt({ text, byteLength, tooLong: text.length > MAX_MESSAGE_CHARACTERS, tooLarge: false });
      return;
    }
    const path = pastedWindowsPath(text);
    if (path && window.echoDesktopConfig?.openWindowsPath && editor && !editor.isActive("codeBlock") && !editor.isActive("markdownSection") && !editor.isActive("code")) {
      const { from } = editor.state.selection;
      if (editor.commands.insertContent({ type: "text", text, marks: [] })) {
        const to = editor.state.selection.to;
        if (editor.state.doc.textBetween(from, to) === text) {
          setPathSuggestion({ path, from, to, doc: editor.state.doc });
        }
      }
      return;
    }
    insertPastedContent(text);
  }

  function insertWindowsPathLink() {
    if (editor && pathSuggestion?.doc === editor.state.doc) {
      const { from, to, path } = pathSuggestion;
      editor.chain().focus()
        .insertContentAt({ from, to }, [
          { type: "text", text: path, marks: [{ type: "link", attrs: { href: windowsPathHref(path) } }] },
          { type: "text", text: " " },
        ])
        .setTextSelection(from + path.length + 1)
        .unsetLink()
        .run();
    }
    setPathSuggestion(null);
  }

  function insertPastedContent(text) {
    if (!editor) return;
    // Pasted Markdown is source text. The Markdown section is the explicit
    // place where that source is interpreted when the message is rendered.
    if (editor.isActive("markdownSection") || editor.isActive("codeBlock")) {
      editor.commands.insertContent({ type: "text", text });
      return;
    }
    editor.commands.insertContent({ type: "text", text });
  }

  function startListFromShortcut(text) {
    if (text !== " " || !editor || editor.isActive("codeBlock") || editor.isActive("markdownSection")) return false;
    const { selection } = editor.state;
    if (!selection.empty || !selection.$from.parent.isTextblock) return false;
    const before = selection.$from.parent.textBetween(0, selection.$from.parentOffset, "\n", "\n");
    const lineStart = before.lastIndexOf("\n") + 1;
    const marker = before.slice(lineStart);
    const match = marker.match(/^(?:([*+-])|(\d+\.))$/);
    if (!match) return false;

    const startsAfterLineBreak = lineStart > 0;
    const chain = editor.chain().focus().deleteRange({
      from: selection.$from.start() + Math.max(0, lineStart - 1),
      to: selection.from,
    });
    if (startsAfterLineBreak && editor.can().splitBlock()) chain.splitBlock();
    (match[2] ? chain.toggleOrderedList() : chain.toggleBulletList()).run();
    return true;
  }

  textInputHandlerRef.current = startListFromShortcut;

  function pasteAsText() {
    if (!pastePrompt || pastePrompt.tooLong || pastePrompt.tooLarge) return;
    insertPastedContent(pastePrompt.text);
    clearPastePrompt();
  }

  function attachPastedText() {
    if (!pastePrompt || pastePrompt.tooLarge || !showAttachments) return;
    const file = createPasteAttachment(pastePrompt.text);
    clearPastePrompt();
    stageFiles([file]);
  }

  function clearPastePrompt() {
    setPastePrompt(null);
    setPasteBlockedNotice(null);
  }

  function applyMention(picked) {
    if (!mention || !editor) return;
    // Anchor the boundary after a mention to the interface direction. The
    // marker is removed by htmlToMarkdown before delivery, but prevents a
    // following RTL run from visually pulling the neutral space/mention out
    // of order while editing in an LTR composer.
    const trailingMentionSpace = document.documentElement.dataset.interfaceDirection === "rtl" ? " \u200F" : " \u200E";
    if (picked.groupMention) {
      editor.chain().focus().insertContentAt({ from: mention.from, to: mention.to }, [
        { type: "groupMention", attrs: { token: `@${picked.username}`, label: picked.displayName } },
        { type: "text", text: trailingMentionSpace },
      ]).run();
      syncParagraphDirections(editor);
      setMention(null);
      return;
    }
    if (mention.trigger === "@") {
      const label = picked.broadcast ? picked.username : picked.displayName;
      editor.chain().focus().insertContentAt({ from: mention.from, to: mention.to }, [{ type: "userMention", attrs: { username: picked.username, label } }, { type: "text", text: trailingMentionSpace }]).run();
      syncParagraphDirections(editor);
      setMention(null);
      return;
    }
    if (picked.workItemTag) {
      const text = workItemLabel(picked.workItemId, picked);
      editor.chain().focus().insertContentAt({ from: mention.from, to: mention.to }, [
        { type: "text", text, marks: [{ type: "link", attrs: { href: picked.url } }] },
        { type: "text", text: " " },
      ]).run();
      syncParagraphDirections(editor);
      setMention(null);
      return;
    }
    if (mention.trigger === "#") {
      editor.chain().focus().insertContentAt({ from: mention.from, to: mention.to }, [{ type: "channelMention", attrs: { channelId: picked.id, name: picked.name } }, { type: "text", text: trailingMentionSpace }]).run();
      syncParagraphDirections(editor);
      setMention(null);
      return;
    }
    const value = mention.trigger === "#" ? `#${picked.name}` : `@${picked.username}`;
    editor.chain().focus().insertContentAt({ from: mention.from, to: mention.to }, `${value} `).run();
    syncParagraphDirections(editor);
    setMention(null);
  }

  // Open a small dialog to add a hyperlink (replaces the clunky window.prompt).
  // Prefills the label from any selected text and remembers the caret position.
  function openLinkDialog() {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    setLinkDraft({ text: editor.state.doc.textBetween(from, to), url: "", from, to });
  }

  function confirmLink() {
    if (!linkDraft) return;
    const url = linkDraft.url.trim();
    if (!url) return;
    const path = pastedWindowsPath(url) || windowsPathFromHref(url);
    if (path && !window.echoDesktopConfig?.openWindowsPath) {
      onToast?.({ message: t("windowsPathLinksWindowsOnly"), tone: "error" });
      return;
    }
    const href = path ? windowsPathHref(path) : /^(https?:\/\/|mailto:)/i.test(url) ? url : `https://${url}`;
    const label = (linkDraft.text.trim() || url).trim();
    editor?.chain()
      .focus()
      .insertContentAt(
        { from: linkDraft.from, to: linkDraft.to },
        [
          { type: "text", text: label, marks: [{ type: "link", attrs: { href } }] },
          { type: "text", text: " " },
        ]
      )
      .setTextSelection(linkDraft.from + label.length + 1)
      .unsetLink()
      .run();
    setLinkDraft(null);
  }

  // Insert at the saved caret and dismiss the picker after one selection.
  function insertEmoji(emoji) {
    const customEmojiSrc = typeof emoji === "object" ? customEmojiUrls.get(emoji.url) : null;
    const content = typeof emoji === "string"
      ? emoji
      : customEmojiSrc
        ? { type: "customEmoji", attrs: { name: emoji.name, src: customEmojiSrc } }
        : `:${emoji?.name || ""}:`;
    if (content) editor?.chain().focus().insertContent(content).run();
    setEmojiOpen(false);
  }

  function handleKeyDown(e) {
    if (editing && e.key === "Escape") {
      e.preventDefault();
      onEditCancel?.();
      return;
    }
    // Once the user starts typing, get the picker out of the way. The picker
    // keeps the editor focused when it opens, so printable keys arrive here;
    // keys pressed inside the picker itself do not.
    if (emojiOpen && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      setEmojiOpen(false);
    }
    if (mention && activeIdx === -1 && (e.key === "Enter" || e.key === "Tab")) {
      // A live update removed the selected row. Do not insert a different
      // recipient or send the draft on this keystroke.
      e.preventDefault();
      setActiveSuggestionId(null);
      return;
    }
    if (mention && suggestions.length) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveSuggestionId(suggestions[(activeIdx + 1) % suggestions.length].id);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveSuggestionId(suggestions[(Math.max(0, activeIdx) - 1 + suggestions.length) % suggestions.length].id);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        applyMention(suggestions[activeIdx]);
        return;
      }
      if (e.key === "Escape") {
        setMention(null);
        return;
      }
    }
    if (e.key === "Enter" && editor) {
      if (pastePrompt) {
        e.preventDefault();
        setPasteBlockedNotice(t("pasteBlockedBeforeSend"));
        return;
      }
      if (editor.isActive("codeBlock") || editor.isActive("markdownSection")) {
        e.preventDefault();
        if (e.shiftKey) editor.chain().focus().insertContent("\n").run();
        else editor.chain().focus().exitCode().run();
        return;
      }
      if (editor.isActive("code")) {
        e.preventDefault();
        editor.chain().focus().toggleCode().splitBlock().run();
        return;
      }
      if (!e.shiftKey && !editor.isActive("bulletList") && !editor.isActive("orderedList")) {
        const { selection } = editor.state;
        if (selection.empty && selection.$from.parent.isTextblock) {
          const before = selection.$from.parent.textBetween(0, selection.$from.parentOffset, "\n", "\n");
          const lineStart = before.lastIndexOf("\n") + 1;
          const marker = before.slice(lineStart);
          const match = marker.match(/^(?:([*+-])|(\d+\.))[ \t]*$/);
          if (match) {
            e.preventDefault();
            const startsAfterLineBreak = lineStart > 0;
            const chain = editor.chain().focus().deleteRange({
              from: selection.$from.start() + Math.max(0, lineStart - 1),
              to: selection.from,
            });
            if (startsAfterLineBreak && editor.can().splitBlock()) chain.splitBlock();
            (match[2] ? chain.toggleOrderedList() : chain.toggleBulletList()).run();
            return;
          }
        }
      }
      if (
        e.shiftKey
        || editor.isActive("bulletList")
        || editor.isActive("orderedList")
        || editor.isActive("blockquote")
      ) return;
      if (!showSend && !submitOnEnter) return;
      e.preventDefault();
      handleSend();
    }
  }

  function completeDraftSubmission(attachments, submittedDraft) {
    finishSubmission(attachments, () => {
      if (!draftKey || readString(draftKey) !== submittedDraft) return false;
      writeString(draftKey, null);
      return true;
    });
  }

  // Keep the draft until the server acknowledges the message.
  function doSend(body, attachments, survey = null, retro = null) {
    onError?.(null);
    const socket = getSocket();
    if (!socket.connected) {
      onError?.(t("reconnectingDraft"));
      return false;
    }
    if (!beginSubmission()) return false;
    const submittedDraft = draftKey ? readString(draftKey) : null;
    socket.timeout(30000).emit("message:send", { channelId: targetChannelId, body, attachments, parentId, broadcastToChannel: !!alsoSendToChannel, survey, retro }, (error, res) => {
      if (error || res?.error) {
        endSubmission(res?.error || t("genericError"));
        return;
      }
      if (survey || retro) finishSubmission(attachments, () => false);
      else completeDraftSubmission(attachments, submittedDraft);
      if (composerMountedRef.current) onSent?.();
    });
    return true;
  }

  function sendSurvey() {
    if (!surveyDraft) return;
    const question = surveyDraft.question.trim();
    const options = surveyDraft.options.map((label) => label.trim()).filter(Boolean);
    if (!question || options.length < 2) {
      setSurveyDraft((draft) => ({ ...draft, error: t("surveyNeedsQuestionAndOptions") }));
      return;
    }
    if (duplicateSurveyOptionCount > 0) {
      setSurveyDraft((draft) => ({ ...draft, error: t("surveyOptionsMustBeUnique") }));
      return;
    }
    if (doSend(question, [], { question, options: options.map((label) => ({ label })), allowMultiple: surveyDraft.allowMultiple })) {
      setSurveyDraft(null);
      restoreComposerFocus();
    }
  }
  function sendRetro() {
    const title = retroDraft?.title.trim();
    if (!title) return setRetroDraft((draft) => ({ ...draft, error: t("retrospectiveTitleRequired") }));
    if (doSend(title, [], null, { title })) {
      setRetroDraft(null);
      restoreComposerFocus();
    }
  }
  function restoreComposerFocus() {
    window.requestAnimationFrame(() => {
      if (!editor?.isDestroyed) editor?.commands.focus();
    });
  }

  // Format a Date as a local "YYYY-MM-DDTHH:MM:SS" string for <input datetime-local>.
  function toLocalInput(d) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  // Schedule the composed message for a given Date (shared by the quick option
  // and the custom dialog).
  async function scheduleFor(when, inScheduleModal = false) {
    if (pastePrompt || busy) return;
    const reportError = (message) => {
      if (inScheduleModal) setScheduleError(message);
      else onError?.(message);
    };
    if (!(when instanceof Date) || Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
      reportError(t("pickFutureTime"));
      return;
    }
    const hasContent = hasSendableContent(editor);
    if (!hasContent && pending.length === 0) {
      reportError(t("writeBeforeScheduling"));
      return;
    }
    const body = hasContent ? deliveryMarkdown(editor) : "";
    if (!beginSubmission()) return;
    const submittedDraft = draftKey ? readString(draftKey) : null;
    try {
      if (inScheduleModal) setScheduleError(null);
      else onError?.(null);
      await api.scheduleMessage(targetChannelId, {
        body,
        attachments: pending,
        scheduledFor: when.toISOString(),
      });
      setScheduleAt(null);
      completeDraftSubmission(pending, submittedDraft);
      refreshScheduled();
    } catch (err) {
      endSubmission(inScheduleModal ? null : err.message);
      if (inScheduleModal) reportError(err.message);
    }
  }

  // Open the custom schedule dialog (default: one hour from now).
  function openSchedule() {
    if (pastePrompt || busy) return;
    onError?.(null);
    setScheduleError(null);
    setSendMenuOpen(false);
    const hasContent = hasSendableContent(editor);
    if (!hasContent && pending.length === 0) {
      onError?.(t("writeBeforeScheduling"));
      return;
    }
    const next = new Date(Date.now() + 60 * 60 * 1000);
    next.setMinutes(Math.ceil(next.getMinutes() / 5) * 5, 0, 0);
    setScheduleAt(toLocalInput(next));
  }

  function scheduleTomorrow9() {
    setSendMenuOpen(false);
    scheduleFor(tomorrow9am());
  }

  function confirmSchedule() {
    scheduleFor(new Date(scheduleAt), true);
  }

  async function cancelScheduled(id) {
    const scheduled = scheduledMsgs.find((message) => message.id === id);
    try {
      await api.cancelScheduled(id);
      setScheduledMsgs((prev) => prev.filter((s) => s.id !== id));
      if (scheduled) setUndoScheduled({ scheduled, busy: false });
    } catch (err) {
      onError?.(err.message);
    }
  }

  async function undoCancelScheduled() {
    if (!undoScheduled || undoScheduled.busy) return;
    setUndoScheduled((current) => current && { ...current, busy: true });
    try {
      await api.scheduleMessage(undoScheduled.scheduled.channelId, {
        body: undoScheduled.scheduled.body,
        parentId: undoScheduled.scheduled.parentId,
        attachments: undoScheduled.scheduled.attachments,
        scheduledFor: undoScheduled.scheduled.scheduledFor,
      });
      setUndoScheduled(null);
      refreshScheduled();
    } catch (err) {
      setUndoScheduled((current) => current && { ...current, busy: false });
      onError?.(err.message);
    }
  }

  function startSchedEdit(s) {
    setScheduleError(null);
    setEditingSched({ id: s.id, body: s.body, at: toLocalInput(new Date(s.scheduledFor)) });
  }

  async function saveSchedEdit() {
    const { id, body, at } = editingSched;
    const when = new Date(at);
    if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
      setScheduleError(t("pickFutureTime"));
      return;
    }
    const orig = scheduledMsgs.find((s) => s.id === id);
    if (!body.trim() && (orig?.attachments?.length || 0) === 0) {
      setScheduleError(t("scheduledMessageCannotBeEmpty"));
      return;
    }
    try {
      setScheduleError(null);
      const { scheduled } = await api.updateScheduled(id, {
        body: body.trim(),
        scheduledFor: when.toISOString(),
      });
      setScheduledMsgs((prev) =>
        prev
          .map((s) => (s.id === id ? scheduled : s))
          .sort((a, b) => new Date(a.scheduledFor) - new Date(b.scheduledFor))
      );
      setEditingSched(null);
    } catch (err) {
      setScheduleError(err.message);
    }
  }

  function handleSend(e) {
    e?.preventDefault();
    if (onSend) {
      onSend(editor ? deliveryMarkdown(editor).trim() : "");
      return;
    }
    if (!showSend) return;
    if (pastePrompt) {
      setPasteBlockedNotice(t("pasteBlockedBeforeSend"));
      return;
    }
    const hasContent = hasSendableContent(editor);
    if (!hasContent && pending.length === 0) return; // nothing to send
    if (busy) return; // wait for uploads and submissions
    const body = hasContent ? deliveryMarkdown(editor) : "";
    if (editing) {
      if (!body.trim() && pending.length === 0) return;
      onError?.(null);
      getSocket().emit("message:edit", {
        messageId: editing.id,
        body: body.trim(),
        attachments: pending,
      }, (res) => {
        if (replacePendingRef.current !== replacePending) return;
        if (res?.error) {
          onError?.(res.error);
          return;
        }
        editor?.commands.clearContent(true);
        clearAttachments();
        setMention(null);
        setEmojiOpen(false);
        onEditSave?.();
      });
      return;
    }
    const attachments = pending;
    const proceed = () => {
      stopTyping();
      doSend(body, attachments);
    };
    // Hold the send if it @-mentions non-members of a private channel.
    if (gate(body, proceed)) return;
    proceed();
  }

  keyDownHandlerRef.current = handleKeyDown;
  pasteHandlerRef.current = handlePaste;

  const keepFocus = (e) => e.preventDefault();

  function runFormatting(action) {
    if (!editor) return;
    action(editor.chain().focus()).run();
    syncEditorState(editor);
  }

  function toggleList(kind) {
    if (!editor) return;

    const selection = editor.state.selection;
    const startsAfterManualLineBreak = selection.empty
      && !editor.isActive("bulletList")
      && !editor.isActive("orderedList")
      && selection.$from.nodeBefore?.type.name === "hardBreak";
    const chain = editor.chain().focus();
    if (startsAfterManualLineBreak && editor.can().splitBlock()) {
      chain.deleteRange({ from: selection.from - 1, to: selection.from }).splitBlock();
    }
    (kind === "ordered" ? chain.toggleOrderedList() : chain.toggleBulletList()).run();
    syncEditorState(editor);
  }

  return (
    <form
      ref={composerRef}
      className={`composer${editing ? " is-editing" : ""}${draggingFiles ? " dragging-files" : ""}${disabled ? " is-disabled" : ""}${mention ? " has-mention" : ""}${mentionAtEmptyParagraphStart ? " has-mention-empty" : ""}${mentionQueryIsRtl ? " has-mention-rtl" : ""}`}
      data-testid="composer"
      onSubmit={handleSend}
    >
      {draggingFiles && (
        <div className="composer-drop-overlay screen-drop-overlay" data-testid="composer-drop-overlay" aria-hidden="true">
          Drop files to attach
        </div>
      )}
      {editing && (
        <div className="composer-editing" data-testid="composer-editing">
          <div>
            <strong>{t("editingMessage")}</strong>
            <span>{t("editMessageHint")}</span>
          </div>
          <button type="button" className="composer-edit-cancel" onClick={onEditCancel}>
            {t("cancel")}
          </button>
        </div>
      )}
      {!editing && !isThread && scheduledMsgs.length > 0 && (
        <button
          type="button"
          className="scheduled-banner"
          aria-label={t("viewScheduledFor").replace("{count}", String(scheduledMsgs.length)).replace("{target}", scheduledTargetLabel)}
          onClick={() => {
            refreshScheduled();
            setShowScheduled(true);
          }}
        >
          <span className="scheduled-banner-icon" aria-hidden="true">
            <CalendarClock size={17} strokeWidth={2} />
          </span>
          <span className="scheduled-banner-copy">
            <strong>{t(scheduledMsgs.length === 1 ? "scheduledMessageSingular" : "scheduledMessagesPlural").replace("{count}", String(scheduledMsgs.length))}</strong>
            <span>{t("scheduledForTarget").replace("{target}", scheduledTargetLabel)}</span>
          </span>
          <span className="scheduled-banner-action">
            {t("view")}
            <ChevronRight size={15} strokeWidth={2.2} aria-hidden="true" />
          </span>
        </button>
      )}

      {pathSuggestion && editor && pathSuggestion.doc === editor.state.doc && (
        <div className="composer-paste-prompt" aria-label={t("fileOrFolderPathDetected")} data-testid="composer-path-suggestion">
          <span>{t("fileOrFolderPathDetected")}</span>
          <div className="composer-paste-actions">
            <button type="button" className="btn-primary" onClick={insertWindowsPathLink}>{t("makePathLink")}</button>
            <button type="button" className="composer-paste-dismiss" onClick={() => setPathSuggestion(null)}>{t("keepPathText")}</button>
          </div>
        </div>
      )}

      {pastePrompt && (
        <div
          className={`composer-paste-prompt${pastePrompt.tooLarge ? " is-error" : ""}`}
          role="dialog"
          aria-label={t("pasteOptions")}
          data-testid="composer-paste-prompt"
        >
          <div className="composer-paste-content">
            <span className="composer-paste-icon" aria-hidden="true"><Paperclip size={18} strokeWidth={2} /></span>
            <div className="composer-paste-copy">
              <strong>{pastePrompt.tooLarge ? t("pasteTooLargeTitle") : pastePrompt.tooLong ? t("pasteTooLongTitle") : t("attachPastePrompt")}</strong>
              {(pastePrompt.tooLarge || pastePrompt.tooLong) && (
                <span>
                  {pastePrompt.tooLarge
                    ? `${formatSize(pastePrompt.byteLength)} · ${t("filesLimited")}`
                    : `${pastePrompt.text.length.toLocaleString(interfaceLocale())} ${t("pasteCharacters")} · ${t("messagesSupportUpTo").replace("{count}", MAX_MESSAGE_CHARACTERS.toLocaleString(interfaceLocale()))}`}
                </span>
              )}
            </div>
          </div>
          <div className="composer-paste-actions">
            {!pastePrompt.tooLarge && showAttachments && (
              <button type="button" className="btn-primary" onClick={attachPastedText}>{t("attachAsFile")}</button>
            )}
            {!pastePrompt.tooLarge && pastePrompt.text.length <= MAX_MESSAGE_CHARACTERS && (
              <button type="button" className="btn-secondary" onClick={pasteAsText}>{t("pasteAsText")}</button>
            )}
            <button type="button" className="composer-paste-dismiss" onClick={clearPastePrompt}>
              {pastePrompt.tooLarge ? t("dismiss") : t("cancel")}
            </button>
          </div>
        </div>
      )}

      {!editing && scheduleAt !== null && (
        <Modal
          title={t("scheduleMessage")}
          className="schedule-modal"
          backdropClassName="schedule-modal-backdrop"
          onClose={() => {
            setScheduleAt(null);
            setScheduleError(null);
          }}
        >
          <p className="settings-hint">{t("scheduleHint")}</p>
          <div className="schedule-presets">
            {SCHEDULE_PRESETS.map(({ label, getWhen }) => (
              <button
                type="button"
                key={label}
                onClick={() => {
                  setScheduleError(null);
                  setScheduleAt(toLocalInput(getWhen()));
                }}
              >
                {t(label)}
              </button>
            ))}
          </div>
          <label className="schedule-custom-field survey-question-field">
            <span>{t("customDateAndTime")}</span>
            <input
              className="settings-input schedule-input"
              type="datetime-local"
              step={300}
              value={scheduleAt}
              min={toLocalInput(new Date(Date.now() + 60 * 1000))}
              onChange={(e) => {
                setScheduleError(null);
                setScheduleAt(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  if (!showSend) return;
                  e.preventDefault();
                  confirmSchedule();
                }
              }}
            />
          </label>
          <div className="schedule-preview-time">
            <span>{t("willSend")}</span>
            <strong>{scheduleAt ? formatScheduleTime(new Date(scheduleAt)) : t("pickTime")}</strong>
          </div>
          {scheduleError && <div className="error schedule-error" role="alert">{scheduleError}</div>}
          <ModalActions>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setScheduleAt(null);
                setScheduleError(null);
              }}
            >
              {t("cancel")}
            </button>
            <button type="button" className="btn-primary" onClick={confirmSchedule} disabled={busy}>
              {t("scheduleAction")}
            </button>
          </ModalActions>
        </Modal>
      )}

      {!editing && surveyDraft && (
        <Modal title={t("sendSurvey")} className="survey-modal" testId="survey-modal" onClose={() => { setSurveyDraft(null); restoreComposerFocus(); }}>
          <label className="schedule-custom-field survey-question-field">
            <span>{t("surveyQuestion")}</span>
            <input className="settings-input" autoFocus value={surveyDraft.question} placeholder={t("surveyQuestionPlaceholder")} onChange={(e) => setSurveyDraft((d) => ({ ...d, question: e.target.value, error: null }))} />
          </label>
          <div className="schedule-custom-field survey-options-field">
            <span>{t("surveyOptions")}</span>
            <div ref={surveyOptionsListRef} className="survey-options-list">
              {surveyDraft.options.map((option, index) => {
                const normalized = option.trim().toLowerCase();
                const duplicate = normalized && surveyDraft.options.slice(0, index).some((candidate) => (
                  candidate.trim().toLowerCase() === normalized
                ));
                return (
                  <div className="survey-option-entry" key={index}>
                    <input
                      className="settings-input"
                      maxLength={MAX_SURVEY_OPTION_CHARACTERS}
                      value={option}
                      placeholder={t("surveyOption").replace("{number}", String(index + 1))}
                      aria-describedby={duplicate ? `survey-option-warning-${index}` : undefined}
                      onChange={(e) => setSurveyDraft((d) => ({ ...d, options: d.options.map((v, i) => i === index ? e.target.value : v), error: null }))}
                    />
                    {duplicate && <span id={`survey-option-warning-${index}`} className="survey-option-warning">{t("surveyDuplicateOption")}</span>}
                  </div>
                );
              })}
            </div>
            {surveyDraft.options.length < 10 && <button type="button" className="btn-secondary survey-add-option" onClick={() => setSurveyDraft((d) => ({ ...d, options: [...d.options, ""] }))}>{t("addOption")}</button>}
          </div>
          <label className={`survey-multiple-toggle${surveyDraft.allowMultiple ? " is-enabled" : ""}`}>
            <input
              type="checkbox"
              checked={surveyDraft.allowMultiple}
              aria-label={t("allowMultipleSelections")}
              onChange={(e) => setSurveyDraft((d) => ({ ...d, allowMultiple: e.target.checked }))}
            />
            <span className="survey-multiple-switch" aria-hidden="true"><span /></span>
            <span className="survey-multiple-copy">
              <span>{t("multipleSelections")}</span>
              <span className="survey-multiple-state">{surveyDraft.allowMultiple ? t("on") : t("off")}</span>
            </span>
          </label>
          {surveyDraft.error && <div className="error" role="alert">{surveyDraft.error}</div>}
          <ModalActions>
            <button type="button" className="btn-secondary" onClick={() => { setSurveyDraft(null); restoreComposerFocus(); }}>{t("cancel")}</button>
            <button type="button" className="btn-primary" onClick={sendSurvey}>{t("sendSurvey")}</button>
          </ModalActions>
        </Modal>
      )}
      {!editing && retroDraft && (
        <Modal title={<><span className="retro-create-title-icon"><LayoutPanelTop size={20} /></span><span>{t("startRetrospective")}</span></>} className="survey-modal retro-create-modal" onClose={() => { setRetroDraft(null); restoreComposerFocus(); }}>
          <p className="settings-hint">{t("retrospectiveHint")}</p>
          <label className="schedule-custom-field survey-question-field"><span>{t("boardTitle")}</span><input className="settings-input" autoFocus value={retroDraft.title} maxLength={500} placeholder={t("retrospectiveTitlePlaceholder")} onChange={(event) => setRetroDraft((draft) => ({ ...draft, title: event.target.value, error: null }))} onKeyDown={(event) => { if (event.key === "Enter") sendRetro(); }} /></label>
          {retroDraft.error && <div className="error" role="alert">{retroDraft.error}</div>}
          <ModalActions><button type="button" className="btn-secondary" onClick={() => { setRetroDraft(null); restoreComposerFocus(); }}>{t("cancel")}</button><button type="button" className="btn-primary" disabled={!retroDraft.title.trim()} onClick={sendRetro}>{t("createRetrospective")}</button></ModalActions>
        </Modal>
      )}

      {!editing && showScheduled && (
        <Modal
              title={t("scheduledMessages")}
          className="scheduled-modal"
          onClose={() => {
            setShowScheduled(false);
            setEditingSched(null);
            setScheduleError(null);
          }}
        >
          {scheduleError && <div className="error schedule-error" role="alert">{scheduleError}</div>}
          {scheduledMsgs.length > 0 && (
            <div className="scheduled-modal-intro">
              <span className="scheduled-modal-icon" aria-hidden="true">
                <CalendarClock size={18} strokeWidth={1.9} />
              </span>
              <div>
                <span className="scheduled-modal-eyebrow">{t("upcomingMessages")}</span>
                <strong><span className="scheduled-modal-count">{scheduledMsgs.length}</span> {t("queuedForTarget").replace("{target}", scheduledTargetLabel)}</strong>
                <span>{t("scheduledMessagesHint").replace("{target}", scheduledTargetLabel)}</span>
              </div>
            </div>
          )}
          {scheduledMsgs.length === 0 ? (
            <div className="scheduled-empty">
              <span className="scheduled-empty-icon" aria-hidden="true">
                <CalendarClock size={22} strokeWidth={1.8} />
              </span>
              <strong>{t("nothingScheduled")}</strong>
              <span>{t("scheduledMessagesHint").replace("{target}", scheduledTargetLabel)}</span>
            </div>
          ) : (
            <div className="scheduled-list">
              {scheduledMsgs.map((s, index) =>
                editingSched?.id === s.id ? (
                  <div className="scheduled-item editing" key={s.id}>
                    <div className="scheduled-edit">
                      <div className="scheduled-edit-heading">
                        <strong>{t("editScheduledMessage")}</strong>
                        <span>{t("updateScheduledMessageHint")}</span>
                      </div>
                      <textarea
                        className="settings-input"
                        rows={2}
                        dir="auto"
                        value={editingSched.body}
                        onChange={(e) => setEditingSched((d) => ({ ...d, body: e.target.value }))}
                      />
                      <input
                        className="settings-input"
                        type="datetime-local"
                        value={editingSched.at}
                        min={toLocalInput(new Date(Date.now() + 60 * 1000))}
                        onChange={(e) => setEditingSched((d) => ({ ...d, at: e.target.value }))}
                      />
                      <div className="scheduled-edit-actions">
                        <button type="button" className="btn-secondary" onClick={() => setEditingSched(null)}>
                          {t("cancel")}
                        </button>
                        <button type="button" className="btn-primary" onClick={saveSchedEdit}>
                          {t("save")}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className={`scheduled-item${index === 0 && s.status !== "failed" ? " is-next" : ""}${s.status === "failed" ? " is-failed" : ""}`} key={s.id}>
                    <span className="scheduled-item-marker" aria-hidden="true">
                      <CalendarClock size={15} strokeWidth={2} />
                    </span>
                    <div className="scheduled-body">
                      <div className="scheduled-when">
                        {index === 0 && s.status !== "failed" && <span className="scheduled-next-label">{t("nextUp")}</span>}
                        {formatDateTime(s.scheduledFor)}
                      </div>
                      {s.status === "failed" && <div className="scheduled-failed-label">{t("scheduledDeliveryFailed")}</div>}
                      <div className="scheduled-preview" dir="auto">
                        {s.body || t("attachmentCount").replace("{count}", String(s.attachments.length))}
                      </div>
                      {!!s.attachments?.length && (
                        <span className="scheduled-attachments">{t("attachmentCount").replace("{count}", String(s.attachments.length))}</span>
                      )}
                    </div>
                    <div className="scheduled-actions">
                      {s.status !== "failed" && (
                        <button type="button" className="scheduled-edit-btn" onClick={() => startSchedEdit(s)}>
                          {t("edit")}
                        </button>
                      )}
                      <button type="button" className="link-danger" onClick={() => cancelScheduled(s.id)}>
                        {t("cancelScheduledMessage")}
                      </button>
                    </div>
                  </div>
                )
              )}
            </div>
          )}
          {undoScheduled && (
            <div className="scheduled-undo" role="status">
              <span>{t("scheduledMessageCanceled")}</span>
              <button type="button" onClick={undoCancelScheduled} disabled={undoScheduled.busy}>
                {undoScheduled.busy ? t("restoring") : t("undo")}
              </button>
            </div>
          )}
        </Modal>
      )}

      {linkDraft && (
        <Modal title={t("addLink")} className="link-modal" onClose={() => setLinkDraft(null)}>
          <label className="link-field">
            <span>{t("text")}</span>
            <input
              className="settings-input"
              value={linkDraft.text}
              placeholder={t("linkTextOptional")}
              onChange={(e) => setLinkDraft((d) => ({ ...d, text: e.target.value }))}
            />
          </label>
          <label className="link-field">
            <span>{t("url")}</span>
            <input
              className="settings-input"
              value={linkDraft.url}
              autoFocus
              placeholder="https://example.com"
              onChange={(e) => setLinkDraft((d) => ({ ...d, url: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  confirmLink();
                }
              }}
            />
          </label>
          <ModalActions>
            <button type="button" className="btn-secondary" onClick={() => setLinkDraft(null)}>
              Cancel
            </button>
            <button type="button" className="btn-primary" disabled={!linkDraft.url.trim()} onClick={confirmLink}>
              Add link
            </button>
          </ModalActions>
        </Modal>
      )}

      {mentionModal}

      {mention && suggestions.length > 0 && mentionPopupPosition && (() => {
        const popup = (
          <div
            ref={mentionPopupRef}
            className={`mention-popup ${mentionQueryIsRtl ? "mention-popup-rtl" : "mention-popup-ltr"}`}
            style={mentionPopupPosition}
          >
            <div className="mention-popup-head">{mention.trigger === "#" ? t("mentionChannelsAndWorkItems") : t("mentionPeopleAndGroups")}</div>
            <div className="mention-popup-results">
            {suggestions.map((u, idx) => (
              <button
                ref={idx === activeIdx ? activeMentionItemRef : null}
                type="button"
                key={u.id}
                className={`mention-item ${idx === activeIdx ? "active" : ""}`}
                onMouseEnter={() => setActiveSuggestionId(u.id)}
                onPointerDown={keepFocus}
                onMouseDown={keepFocus}
                onClick={() => applyMention(u)}
              >
                {u.workItemTag ? (
                  <span className="mention-mega">{workItemTypeEmoji(u.type)}</span>
                ) : u.channelTag ? (
                  <span className="mention-channel-mark">#</span>
                ) : u.broadcast ? (
                  <span className="mention-mega">📣</span>
                ) : u.groupMention ? (
                  <span className="mention-mega">👥</span>
                ) : (
                  <Avatar name={u.displayName} src={u.avatarUrl} size={26} />
                )}
                <span className="mention-item-copy">
                  <span className={`mi-name${u.channelTag ? " mi-name-channel" : ""}`} dir={u.channelTag ? "ltr" : "auto"}>{u.workItemTag ? workItemLabel(u.workItemId, u) : u.channelTag ? `#${u.name}` : u.broadcast ? `@${u.username}` : u.displayName}{!u.channelTag && !u.workItemTag && !u.broadcast && !u.groupMention && u.deprecated && <> <span className="deprecated-label">{t("deprecatedLabel")}</span></>}</span>
                  <span
                    className="mi-handle"
                    dir={u.channelTag || (!u.broadcast && !u.groupMention) ? "ltr" : "auto"}
                  >
                    {u.workItemTag ? t("workItemSuggestionType") : u.channelTag ? t(u.type === "app" ? "appChannelDesktopOnlyTitle" : "mentionPublicChannel") : u.broadcast ? u.displayName : u.groupMention ? u.path : `@${u.username}`}
                  </span>
                </span>
              </button>
            ))}
            </div>
          </div>
        );
        if (typeof document !== "undefined" && composerRef.current?.closest(".modal")) {
          return createPortal(popup, document.body);
        }
        return popup;
      })()}

      {emojiOpen && (
        <EmojiPicker
          onPick={insertEmoji}
          onClose={() => setEmojiOpen(false)}
          customEmojis={customEmojis}
          mode={mode}
          anchorRef={emojiToggleRef}
          onAddCustom={() => {
            setEmojiOpen(false);
            onAddCustomEmoji?.();
          }}
        />
      )}

      {showAttachments && (pending.length > 0 || uploading) && (
        <div className="composer-attachments">
          {pending.map((a) => (
            <div className={`pending-att ${a.uploading ? "uploading" : ""} ${a.isImage ? "is-image" : "is-file"}`} key={a.key}>
              {a.isImage ? (
                <PendingImage attachment={a} onEdit={() => setImageToEdit(a)} editLabel={t("editImage")} />
              ) : (
                <div className={`pending-file${a.name?.startsWith("pasted.") ? " is-pasted" : ""}`}>
                  <span className="pending-file-icon" aria-hidden="true"><FileIcon size={18} strokeWidth={1.8} /></span>
                  <span className="pending-file-name">{a.name}</span>
                  <span className="pending-file-meta">{formatSize(a.size)}</span>
                </div>
              )}
              {a.uploading && (
                <div className="transfer-status">
                  <span>{t("uploading")} {a.progress != null && `${a.progress}%`}</span>
                  <progress max={100} value={a.progress} aria-label={`${t("uploading")} ${a.name}`} />
                </div>
              )}
              {a.failedFile && <button type="button" className="retry-transfer" aria-label={`${t("tryAgain")} · ${a.name}`} onClick={() => retryUpload(a)}>{t("tryAgain")}</button>}
              <button type="button" className="chip-remove pending-remove" title={t("remove")} aria-label={`${t("remove")} · ${a.name}`} onClick={() => removePending(a.key)}>
                <X size={13} strokeWidth={2.4} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}

      {imageToEdit && (
        <Suspense fallback={<div className="custom-image-editor-shell"><div className="image-editor-loading" role="status">{t("loading")}</div></div>}>
          <ImageEditorModal
            attachment={imageToEdit}
            onClose={() => setImageToEdit((current) => current === imageToEdit ? null : current)}
            onSave={(file) => editPending(imageToEdit.key, file)}
          />
        </Suspense>
      )}

      {showFormatting && (
        <div className="composer-toolbar">
          <button type="button" className={`icon-btn fmt fmt-b ${active.bold ? "active" : ""}`} data-testid="composer-bold" title={t("bold")} onMouseDown={keepFocus} onClick={() => runFormatting((chain) => chain.toggleBold())}>
            B
          </button>
          <button type="button" className={`icon-btn fmt fmt-i ${active.italic ? "active" : ""}`} data-testid="composer-italic" title={t("italic")} onMouseDown={keepFocus} onClick={() => runFormatting((chain) => chain.toggleItalic())}>
            I
          </button>
          <button type="button" className={`icon-btn fmt fmt-s ${active.strikethrough ? "active" : ""}`} data-testid="composer-strikethrough" title={t("strikethrough")} onMouseDown={keepFocus} onClick={() => runFormatting((chain) => chain.toggleStrike())}>
            S
          </button>
          <span className="tb-sep" />
          <button type="button" className="icon-btn" data-testid="composer-link" title={t("link")} onMouseDown={keepFocus} onClick={openLinkDialog}>
            <LinkIcon />
          </button>
          <span className="tb-sep" />
          <button type="button" className={`icon-btn ${active.ol ? "active" : ""}`} title={t("orderedList")} onMouseDown={keepFocus} onClick={() => toggleList("ordered")}>
            <OrderedListIcon />
          </button>
          <button type="button" className={`icon-btn ${active.ul ? "active" : ""}`} title={t("bulletedList")} onMouseDown={keepFocus} onClick={() => toggleList("bullet")}>
            <BulletListIcon />
          </button>
          <button type="button" className={`icon-btn ${active.blockquote ? "active" : ""}`} data-testid="composer-blockquote" title={t("blockquote")} onMouseDown={keepFocus} onClick={() => runFormatting((chain) => chain.toggleBlockquote())}>
            <QuoteIcon />
          </button>
          <span className="tb-sep" />
          <button type="button" className={`icon-btn ${active.code ? "active" : ""}`} data-testid="composer-code" title={t("inlineCode")} onMouseDown={keepFocus} onClick={() => runFormatting((chain) => chain.toggleCode())}>
            <CodeIcon />
          </button>
          <button type="button" className={`icon-btn ${active.codeBlock ? "active" : ""}`} data-testid="composer-code-block" title={t("codeBlock")} onMouseDown={keepFocus} onClick={() => runFormatting((chain) => chain.toggleCodeBlock())}>
            <CodeBlockIcon />
          </button>
          <button type="button" className={`icon-btn ${active.markdownSection ? "active" : ""}`} data-testid="composer-markdown-section" title={t("markdownSection")} aria-label={t("markdownSection")} aria-pressed={active.markdownSection} onMouseDown={keepFocus} onClick={() => runFormatting((chain) => chain.toggleNode("markdownSection", "paragraph"))}>
            <MarkdownIcon />
          </button>
        </div>
      )}

      <div className="composer-input">
        <EditorContent editor={editor} />
      </div>

      {isThread && !editing && onAlsoSendToChannelChange && (
        <label className="also-send-to-channel">
          <input
            type="checkbox"
            data-testid="also-send-to-channel"
            aria-label={t("alsoSendReplyTo").replace("{channel}", `#${channel.name}`)}
            checked={alsoSendToChannel}
            onChange={(event) => onAlsoSendToChannelChange(event.target.checked)}
          />
          <span>{t("alsoSendTo")} <bdi dir="ltr">#{channel.name}</bdi></span>
        </label>
      )}

      {pasteBlockedNotice && (
        <div className="composer-paste-notice" data-testid="composer-paste-error" role="alert">
          {pasteBlockedNotice}
        </div>
      )}

      <div className="composer-actions">
        <div className="left">
          {showAttachments && <input ref={fileInputRef} type="file" multiple hidden data-testid="composer-attachments" onChange={onPickFiles} />}
          {(showAttachments || (!editing && !isThread)) && (
            <div className="composer-more-actions">
              <button
                type="button"
                className={`icon-btn plus${moreActionsOpen ? " active" : ""}`}
                data-testid="composer-more-actions"
                title={t("moreMessageActions")}
                aria-label={t("moreMessageActions")}
                aria-haspopup="menu"
                aria-expanded={moreActionsOpen}
                onMouseDown={keepFocus}
                onClick={() => setMoreActionsOpen((open) => !open)}
              >
                <PlusIcon />
              </button>
              {moreActionsOpen && (
                <>
                  <div className="menu-overlay" onClick={() => setMoreActionsOpen(false)} />
                  <div className="composer-more-popover" role="menu" aria-label={t("moreMessageActions")}>
                  {showAttachments && (
                    <button
                      type="button"
                      role="menuitem"
                      className="icon-btn composer-more-action"
                      aria-label={t("attachFiles")}
                      onMouseDown={keepFocus}
                      onClick={() => {
                        setMoreActionsOpen(false);
                        fileInputRef.current?.click();
                      }}
                    >
                      <Paperclip size={17} strokeWidth={1.8} aria-hidden="true" />
                      <span>{t("attachFiles")}</span>
                    </button>
                  )}
                  {!editing && !isThread && (
                    <button
                      type="button"
                      role="menuitem"
                      className="icon-btn composer-more-action"
                      data-testid="composer-survey"
                      aria-label={t("createSurvey")}
                      onMouseDown={keepFocus}
                      onClick={() => {
                        setMoreActionsOpen(false);
                        setSurveyDraft({ question: "", options: ["", ""], allowMultiple: false, error: null });
                      }}
                    >
                      <ChartNoAxesColumnIncreasing size={18} strokeWidth={1.8} aria-hidden="true" />
                      <span>{t("createSurvey")}</span>
                    </button>
                  )}
                  {!editing && !isThread && (
                    <button
                      type="button"
                      role="menuitem"
                      className="icon-btn composer-more-action"
                      data-testid="composer-retro"
                      aria-label={t("createRetrospective")}
                      onMouseDown={keepFocus}
                      onClick={() => {
                        setMoreActionsOpen(false);
                        setRetroDraft({ title: "", error: null });
                      }}
                    >
                      <LayoutPanelTop size={18} strokeWidth={1.8} aria-hidden="true" />
                      <span>{t("createRetrospective")}</span>
                    </button>
                  )}
                  </div>
                </>
              )}
            </div>
          )}
          <button
            type="button"
            className={`icon-btn aa ${showFormatting ? "active" : ""}`}
            data-testid="composer-formatting"
            aria-label={t("formatting")}
            aria-expanded={showFormatting}
            title={t("formatting")}
            onMouseDown={keepFocus}
            onClick={toggleFormatting}
          >
            Aa
          </button>
          <button ref={emojiToggleRef} type="button" className={`icon-btn emoji-toggle ${emojiOpen ? "active" : ""}`} data-testid="composer-emoji-toggle" title={t("emoji")} onMouseDown={keepFocus} onClick={() => setEmojiOpen((v) => !v)}>
            <SmileyIcon />
          </button>
          <RephraseControl
            hasRichTokens={() => !!editor?.view.dom.querySelector("[data-user-mention], [data-group-mention], [data-channel-mention], [data-custom-emoji]")}
            getDraft={() => editor ? deliveryMarkdown(editor) : ""}
            applyDraft={(text) => { if (editor && !editor.isDestroyed) { editor.commands.setContent(composerContent(text), false); syncEditorState(editor); } }}
            restoreFocus={restoreComposerFocus}
            onError={(message) => onToast ? onToast({ message, tone: "error", durationMs: 5000 }) : onError?.(message)}
          />
        </div>

        <div className="right">
          {showSend && <button
            type="submit"
            className={`icon-btn send-btn ${canSend || pending.length ? "ready" : ""}`}
            data-testid={sendTestId || "composer-send"}
            onMouseDown={keepFocus}
            disabled={sendDisabled || ((!canSend && pending.length === 0 && !pastePrompt) && !allowEmptySend) || busy}
            aria-label={sendAriaLabel || (editing ? t("saveEdit") : t("sendMessage"))}
            title={pastePrompt ? t("pasteHandlingHint") : sendTitle || (editing ? t("saveEdit") : t("sendMessage"))}
          >
            <SendIcon />
          </button>}
          {!editing && !isThread && showSchedule && showSend && (
            <button
              type="button"
              className="icon-btn schedule-btn"
              data-testid="composer-send-options"
              aria-label={t("scheduleMessage")}
              title={t("scheduleMessage")}
              onMouseDown={keepFocus}
              onClick={() => setSendMenuOpen((v) => !v)}
              disabled={!!pastePrompt || busy}
            >
              <CalendarClock size={19} strokeWidth={1.7} />
            </button>
          )}
          {!editing && !isThread && showSchedule && showSend && sendMenuOpen && (
            <>
              <div className="menu-overlay" onClick={() => setSendMenuOpen(false)} />
              <div className="send-menu">
                <div className="send-menu-head">{t("scheduleMessage")}</div>
                <button
                  type="button"
                  onClick={scheduleTomorrow9}
                  disabled={(!canSend && pending.length === 0) || !!pastePrompt || busy}
                >
                  <span>{t("scheduleTomorrow")}</span>
                  <span className="send-menu-sub">
                    {tomorrow9am().toLocaleDateString(interfaceLocale(), { weekday: "long", month: "short", day: "numeric" })}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={openSchedule}
                  disabled={(!canSend && pending.length === 0) || !!pastePrompt || busy}
                >
                  <span>{t("customTime")}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </form>
  );
});

export default Composer;

function PendingImage({ attachment, onEdit, editLabel }) {
  const src = useAuthUrl(attachment.previewUrl || attachment.url);
  return (
    <>
      <img src={src || undefined} alt={attachment.name} />
      <button type="button" className="pending-image-edit" disabled={attachment.uploading || !!attachment.failedFile} onClick={onEdit} title={editLabel} aria-label={editLabel}>
        <Pencil size={13} strokeWidth={2.3} aria-hidden="true" />
      </button>
    </>
  );
}
