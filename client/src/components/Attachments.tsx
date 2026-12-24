import { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, DownloadIcon, ExpandIcon, FileIcon, XIcon, ZoomInIcon, ZoomOutIcon } from "lucide-react";
import { formatSize } from "../lib/format.js";
import { useAuthUrl } from "../lib/useAuthUrl.js";
import { fetchFile } from "../api.js";
import { highlightFile, languageForFilename } from "../lib/syntaxHighlight.js";
import { languageDirection } from "../lib/languages.js";
import Avatar from "./Avatar.js";
import { useI18n } from "../lib/i18n.js";
import AppErrorBoundary from "./AppErrorBoundary.js";

// Renders a message's attachments: images inline, everything else as a
// downloadable file chip. Pass onOpenLightbox(src, name) to delegate image
// opening to a parent (e.g. a side-panel lightbox when a thread is open).
export default function Attachments({ attachments = [], onOpenLightbox, sender }) {
  if (!attachments.length) return null;
  return (
    <div className="attachments">
      {attachments.map((a) =>
        a.isImage
          ? <ImageAttachment key={a.key} a={a} onOpenLightbox={onOpenLightbox} sender={sender} />
          : isTextAttachment(a)
            ? <TextAttachment key={a.key} a={a} />
          : isPresentationAttachment(a)
            ? <AppErrorBoundary key={a.key} fallback={<FileAttachment a={a} />}>
                <PresentationAttachment a={a} />
              </AppErrorBoundary>
          : <FileAttachment key={a.key} a={a} />
      )}
    </div>
  );
}

const TEXT_EXTENSIONS = /\.(txt|csv|tsv|log|md|markdown|json|xml|yaml|yml|toml|ini|conf|env|css|js|jsx|ts|tsx|html|java|py|sh|bash)$/i;

function isTextAttachment(a) {
  const type = String(a.contentType || "").toLowerCase();
  return type.startsWith("text/") || ["application/json", "application/xml"].includes(type) || TEXT_EXTENSIONS.test(a.name || "");
}

function isPresentationAttachment(a) {
  const type = String(a.contentType || "").toLowerCase();
  return [
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ].includes(type) || /\.(pptx?)$/i.test(a.name || "");
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;

function Lightbox({ src, name, sender, onClose, inline = false }) {
  const { t } = useI18n();
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragging = useRef(false);
  const didDrag = useRef(false);
  const imageRef = useRef(null);
  const dragStart = useRef({ x: 0, y: 0, ox: 0, oy: 0 });
  const activeSrc = useAuthUrl(src);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && ["+", "=", "-", "_"].includes(e.key)) {
        e.preventDefault();
        const direction = e.key === "-" || e.key === "_" ? -1 : 1;
        setScale((current) => {
          const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, current + direction * 0.5));
          if (next === MIN_SCALE) setOffset({ x: 0, y: 0 });
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const onWheel = useCallback((e) => {
    e.preventDefault();
    setScale((s) => {
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, s * (e.deltaY < 0 ? 1.15 : 0.87)));
      if (next === MIN_SCALE) setOffset({ x: 0, y: 0 });
      return next;
    });
  }, []);

  useEffect(() => {
    const image = imageRef.current;
    if (!image) return undefined;
    image.addEventListener("wheel", onWheel, { passive: false });
    return () => image.removeEventListener("wheel", onWheel);
  }, [onWheel, activeSrc]);

  const onMouseDown = (e) => {
    if (scale <= 1) return;
    dragging.current = true;
    didDrag.current = false;
    dragStart.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
    e.preventDefault();
  };

  const onMouseMove = (e) => {
    if (!dragging.current) return;
    didDrag.current = true;
    setOffset({
      x: dragStart.current.ox + (e.clientX - dragStart.current.x),
      y: dragStart.current.oy + (e.clientY - dragStart.current.y),
    });
  };

  const onMouseUp = () => { dragging.current = false; };

  const handleBackdropClick = () => {
    onClose();
  };

  const handleDownload = () => {
    const a = document.createElement("a");
    a.href = activeSrc;
    a.download = name;
    a.click();
  };

  const changeScale = (next) => {
    const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, next));
    setScale(clamped);
    if (clamped === MIN_SCALE) setOffset({ x: 0, y: 0 });
  };

  const content = (
    <div
      className={inline ? "lightbox-panel" : "lightbox-backdrop"}
      data-testid="attachment-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${name}`}
      onClick={inline ? undefined : handleBackdropClick}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
    >
      <div
        className="lightbox-content"
        onClick={(e) => {
          if (e.target === e.currentTarget) handleBackdropClick();
        }}
      >
        <div
          className="lightbox-img-wrap"
          onClick={(e) => {
            if (e.target === e.currentTarget) handleBackdropClick();
          }}
        >
          <img
            ref={imageRef}
            src={activeSrc}
            alt={name}
            className="lightbox-img"
            onMouseDown={onMouseDown}
            style={{
              transform: `scale(${scale}) translate(${offset.x / scale}px, ${offset.y / scale}px)`,
              cursor: scale > 1 ? "grab" : "zoom-in",
              transition: dragging.current ? "none" : "transform 0.15s ease",
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (didDrag.current) return;
              if (scale > 1) { setScale(1); setOffset({ x: 0, y: 0 }); }
              else setScale(2.5);
            }}
          />
        </div>
        <div className="lightbox-toolbar" onClick={(e) => e.stopPropagation()}>
          <div className="lightbox-sender">
            <Avatar name={sender?.displayName || t("unknownSender")} src={sender?.avatarUrl} size={32} />
            <div className="lightbox-sender-copy">
              <strong>{sender?.displayName || t("unknownSender")}</strong>
              <span className="lightbox-title">{name}</span>
            </div>
          </div>
          <div className="lightbox-toolbar-actions">
            <div className="lb-zoom-control" aria-label={t("zoomControls")}>
              <button className="lb-tool" onClick={() => changeScale(scale - 0.5)} disabled={scale <= MIN_SCALE} title={t("zoomOut")} aria-label={t("zoomOut")}>
                <ZoomOutIcon size={17} strokeWidth={2} />
              </button>
              <span className="lb-zoom-label" data-testid="lightbox-zoom-label" aria-live="polite">{Math.round(scale * 100)}%</span>
              <button className="lb-tool" onClick={() => changeScale(scale + 0.5)} disabled={scale >= MAX_SCALE} title={t("zoomIn")} aria-label={t("zoomIn")}>
                <ZoomInIcon size={17} strokeWidth={2} />
              </button>
            </div>
            <span className="lightbox-toolbar-divider" aria-hidden="true" />
            <button className="lb-tool" data-testid="lightbox-download" onClick={handleDownload} title={t("downloadImage")} aria-label={t("downloadImage")}>
              <DownloadIcon size={18} strokeWidth={2} />
            </button>
            <button className="lb-tool lightbox-close" onClick={onClose} aria-label={t("closeImageViewer")} title={t("closeImageViewer")}>
              <XIcon size={19} strokeWidth={2.25} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(content, document.body);
}

function ImageAttachment({ a, onOpenLightbox, sender }) {
  const src = useAuthUrl(a.url);
  const [open, setOpen] = useState(false);
  const [intrinsicSize, setIntrinsicSize] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const sourceWidth = a.width || intrinsicSize?.width;
  const sourceHeight = a.height || intrinsicSize?.height;
  const ratio = sourceWidth && sourceHeight ? sourceWidth / sourceHeight : 16 / 9;
  const scale = sourceWidth && sourceHeight
    ? Math.min(1, 360 / sourceWidth, 320 / sourceHeight)
    : 1;
  const reservedWidth = sourceWidth ? Math.max(48, Math.round(sourceWidth * scale)) : 320;

  const handleClick = () => {
    if (onOpenLightbox) onOpenLightbox(src, a.name, sender);
    else setOpen(true);
  };

  return (
    <>
      <button
        className={`att-image${loaded ? " is-loaded" : " is-loading"}`}
        data-testid={`image-attachment-${a.key}`}
        onClick={handleClick}
        disabled={!src}
        style={{ width: `${reservedWidth}px`, aspectRatio: String(ratio), cursor: src ? "zoom-in" : "default" }}
      >
        {src && (
          <img
            src={src}
            alt={a.name}
            loading="lazy"
            onLoad={(event) => {
              setIntrinsicSize({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              });
              setLoaded(true);
            }}
            onError={() => setLoaded(true)}
          />
        )}
      </button>
      {open && <Lightbox src={src} name={a.name} sender={sender} onClose={() => setOpen(false)} />}
    </>
  );
}

// Exported so ChannelView can render the zoomable image inside a side panel.
export function LightboxImage({ src, name, sender, onClose }) {
  return <Lightbox src={src} name={name} sender={sender} onClose={onClose} inline />;
}

function FileAttachment({ a }) {
  const src = useAuthUrl(a.url);
  const { t } = useI18n();
  const type = a.name?.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toUpperCase() || a.contentType;
  return (
    <a
      className="att-file"
      aria-label={`${t("downloadFile")} · ${a.name} · ${formatSize(a.size)}`}
      data-testid={`file-attachment-${a.key}`}
      href={src ? `${src}` : undefined}
      onClick={(e) => {
        if (!src) { e.preventDefault(); return; }
        // For downloads, fetch with auth and trigger a save dialog.
        e.preventDefault();
        const link = document.createElement("a");
        link.href = src;
        link.download = a.name;
        link.click();
      }}
    >
      <span className="att-file-icon">
        <FileIcon size={20} strokeWidth={1.5} />
      </span>
      <span className="att-file-info">
        <span className="att-file-name">{a.name}</span>
        <span className="att-file-meta">
          {[type, formatSize(a.size)].filter(Boolean).join(" · ")}
        </span>
      </span>
      <DownloadIcon className="attachment-download" size={17} aria-hidden="true" />
    </a>
  );
}

function PresentationAttachment({ a }) {
  const { t, language } = useI18n();
  const isRtl = languageDirection(language) === "rtl";
  const src = useAuthUrl(a.url);
  const [presentation, setPresentation] = useState(null);
  const [slideIndex, setSlideIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setPresentation(null);
    setSlideIndex(0);
    setError(false);
    if (!src) return undefined;

    Promise.all([import("@web-ppt/core"), fetch(src)])
      .then(async ([{ parse, renderSlideToSvg }, response]) => {
        if (!response.ok) throw new Error("presentation preview failed");
        const parsed = await parse(await response.blob());
        if (cancelled) {
          parsed.dispose?.();
          return;
        }
        setPresentation({ parsed, renderSlideToSvg });
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => () => presentation?.parsed.dispose?.(), [presentation]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
      else if (event.key === "ArrowLeft") changeSlide(isRtl ? 1 : -1);
      else if (event.key === "ArrowRight") changeSlide(isRtl ? -1 : 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, presentation, isRtl]);

  const slide = presentation?.parsed.slides[slideIndex];
  const svg = slide && presentation.renderSlideToSvg(presentation.parsed, slide);
  const download = () => {
    if (!src) return;
    const link = document.createElement("a");
    link.href = src;
    link.download = a.name;
    link.click();
  };
  const changeSlide = (delta) => setSlideIndex((current) => Math.min(
    Math.max(current + delta, 0),
    Math.max((presentation?.parsed.slides.length || 1) - 1, 0)
  ));

  const slideView = svg ? <div className="presentation-slide" onClick={(event) => { event.stopPropagation(); if (!open) setOpen(true); }} dangerouslySetInnerHTML={{ __html: svg }} /> : null;
  return (
    <>
      <div className="presentation-attachment" data-testid={`presentation-attachment-${a.key}`}>
        <div className="presentation-head">
          <span className="att-file-icon"><FileIcon size={20} strokeWidth={1.5} /></span>
          <span className="att-file-info">
            <span className="att-file-name">{a.name}</span>
            <span className="att-file-meta">PowerPoint · {formatSize(a.size)}</span>
          </span>
          <div className="presentation-actions">
            <button type="button" className="att-text-action" onClick={download} disabled={!src} title={t("downloadPresentation")} aria-label={t("downloadPresentation")}>
              <DownloadIcon size={17} strokeWidth={2} />
            </button>
            <button type="button" className="att-text-action" onClick={() => setOpen(true)} disabled={!presentation} title={t("openPresentation")} aria-label={t("openPresentation")}>
              <ExpandIcon size={16} strokeWidth={2} />
            </button>
          </div>
        </div>
        <div
          className={`presentation-preview${presentation ? " is-clickable" : ""}`}
          role="button"
          tabIndex={presentation ? 0 : -1}
          aria-label={presentation ? t("openPresentation") : undefined}
          title={presentation ? t("openPresentation") : undefined}
          onClick={() => presentation && setOpen(true)}
          onKeyDown={(event) => {
            if (presentation && (event.key === "Enter" || event.key === " ")) {
              event.preventDefault();
              setOpen(true);
            }
          }}
        >
          {error ? <span>{t("previewUnavailable")}</span> : svg ? slideView : <span>{t("preparingPreview")}</span>}
        </div>
      </div>
      {open && createPortal(
        <div className="presentation-viewer-backdrop" role="dialog" aria-modal="true" aria-label={`Preview ${a.name}`} onClick={() => setOpen(false)}>
          <div className="presentation-viewer">
            <div className="presentation-viewer-head" onClick={(event) => event.stopPropagation()}>
              <strong>{a.name}</strong>
              <div className="presentation-viewer-actions">
                <span aria-live="polite">
                  {t("slideCounter")
                    .replace("{current}", String(slideIndex + 1))
                    .replace("{total}", String(presentation?.parsed.slides.length || 0))}
                </span>
                <button type="button" onClick={download} title={t("downloadPresentation")} aria-label={t("downloadPresentation")}><DownloadIcon size={18} /></button>
                <button type="button" onClick={() => setOpen(false)} title={t("closePresentation")} aria-label={t("closePresentation")}><XIcon size={18} /></button>
              </div>
            </div>
            <div className="presentation-viewer-body">
              <button type="button" className="presentation-viewer-nav" onClick={(event) => { event.stopPropagation(); changeSlide(-1); }} disabled={slideIndex === 0} title={t("previousSlide")} aria-label={t("previousSlide")}>{isRtl ? <ChevronRight size={32} strokeWidth={2.25} /> : <ChevronLeft size={32} strokeWidth={2.25} />}</button>
              {slideView}
              <button type="button" className="presentation-viewer-nav" onClick={(event) => { event.stopPropagation(); changeSlide(1); }} disabled={!presentation || slideIndex >= presentation.parsed.slides.length - 1} title={t("nextSlide")} aria-label={t("nextSlide")}>{isRtl ? <ChevronLeft size={32} strokeWidth={2.25} /> : <ChevronRight size={32} strokeWidth={2.25} />}</button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

function TextAttachment({ a }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(null);
  const [textComplete, setTextComplete] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // A collapsed attachment should consume no bandwidth or decoded-text
    // memory. The inline preview is capped server-side with Range; opening the
    // dedicated viewer intentionally requests the complete file.
    if (!expanded && !open) return undefined;
    const controller = new AbortController();
    const previewOnly = !open;
    setFailed(false);
    fetchFile(a.url, {
      headers: previewOnly ? { Range: "bytes=0-119999" } : {},
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error("preview failed");
        return response.text();
      })
      .then((value) => {
        if (cancelled) return;
        setText(value);
        setTextComplete(!previewOnly);
      })
      .catch(() => {
        if (!cancelled && !controller.signal.aborted) setFailed(true);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [a.url, expanded, open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const preview = text?.slice(0, 1_600);
  const truncated = text != null && (!textComplete || text.length > 1_600);
  const language = languageForFilename(a.name);
  const languageLabel = language === "plaintext" ? t("text") : language[0].toUpperCase() + language.slice(1);
  // Syntax highlighting is intentionally deferred until the full-screen
  // viewer is opened; attachment cards should stay cheap in long timelines.
  const highlightedText = open && text != null ? highlightFile(text, a.name) : null;
  const download = async () => {
    try {
      const response = await fetchFile(a.url);
      if (!response.ok) throw new Error("download failed");
      const href = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = href;
      link.download = a.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 0);
    } catch {
      setFailed(true);
    }
  };
  return (
    <>
      <div className={`att-text${a.name?.startsWith("pasted.") ? " is-pasted" : ""}`} data-testid={`text-attachment-${a.key}`}>
      <div className="att-text-head">
        <button
          type="button"
          className="att-text-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          <span className="att-file-icon"><FileIcon size={20} strokeWidth={1.5} /></span>
          <span className="att-file-info">
            <span className="att-file-name">{a.name}</span>
            <span className="att-file-meta">{languageLabel} · {formatSize(a.size)}</span>
          </span>
        </button>
        <button
          type="button"
          className="att-text-action att-text-download"
          onClick={download}
          title={t("downloadFile")}
          aria-label={t("downloadFile")}
        >
          <DownloadIcon size={17} strokeWidth={2} />
        </button>
        <button
          type="button"
          className="att-text-action att-text-open att-text-header-open"
          onClick={() => setOpen(true)}
          title={t("openFullScreenPreview")}
          aria-label={`${t("openFullScreenPreview")} of ${a.name}`}
        >
          <ExpandIcon size={16} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
      {expanded && <pre className="att-text-preview">{preview ?? (failed ? t("previewUnavailable") : t("loadingPreview"))}{truncated ? "\n…" : ""}</pre>}
      {expanded && text != null && (
        <div className="att-text-footer">
          <span className="att-text-limit">{truncated ? t("previewTruncated") : t("textPreview")}</span>
        </div>
      )}
      </div>
      {open && createPortal(
        <div
          className="text-viewer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${a.name}`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            setOpen(false);
          }}
        >
          <div className="text-viewer" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
            <div className="text-viewer-head">
              <strong>{a.name}</strong>
              <div className="text-viewer-actions">
                <button
                  type="button"
                  className="text-viewer-download"
                  data-testid="text-viewer-download"
                  onClick={download}
                  title={t("downloadFile")}
                  aria-label={t("downloadFile")}
                >
                  <DownloadIcon size={18} strokeWidth={2} aria-hidden="true" />
                </button>
                <button className="text-viewer-close" type="button" onClick={() => setOpen(false)} aria-label={t("closePreview")} title={t("closePreview")}>
                  <XIcon size={18} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
            </div>
            <pre className="text-viewer-content">{highlightedText ? <code dangerouslySetInnerHTML={{ __html: highlightedText }} /> : t("loadingPreview")}</pre>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
