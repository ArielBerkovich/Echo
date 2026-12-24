import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "../api.js";
import Avatar from "./Avatar.js";
import { formatDateTime } from "../lib/time.js";
import { parseSearchQuery, filterChipLabel } from "../lib/searchQuery.js";
import { queryKeys } from "../lib/queryClient.js";
import { formatSize } from "../lib/format.js";
import { SearchX, X, HashIcon, PaperclipIcon, UserRoundIcon } from "lucide-react";
import { useI18n } from "../lib/i18n.js";

const SNIPPET_MAX = 240;

const FILTER_ICONS = {
  in: HashIcon,
  from: UserRoundIcon,
  has: PaperclipIcon,
};

function SearchFilterChip({ filter, onRemove }) {
  const { t } = useI18n();
  const Icon = FILTER_ICONS[filter.type];
  return (
    <button type="button" onClick={onRemove}
      aria-label={t("removeSearchFilter").replace("{filter}", filterChipLabel(filter))}
      className={`search-chip search-chip-${filter.type}`}>
      <Icon className="search-chip-icon" size={13} strokeWidth={2} aria-hidden="true" />
      {filterChipLabel(filter)}
      <X size={13} aria-hidden="true" />
    </button>
  );
}

function escapeHtml(s) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Build a plain-text excerpt centered on the first matching term, with the
// query terms wrapped in <mark>. Chat messages are short, so this stays cheap.
function snippet(body, query) {
  const text = (body || "").replace(/\s+/g, " ").trim();
  const terms = query.trim().split(/\s+/).filter(Boolean);
  const lower = text.toLowerCase();
  let start = 0;
  if (terms.length) {
    const first = terms
      .map((t) => lower.indexOf(t.toLowerCase()))
      .filter((i) => i >= 0)
      .sort((a, b) => a - b)[0];
    if (first > 80) start = first - 60;
  }
  let excerpt = text.slice(start, start + SNIPPET_MAX);
  if (start > 0) excerpt = "…" + excerpt;
  if (start + SNIPPET_MAX < text.length) excerpt = excerpt + "…";

  let html = escapeHtml(excerpt);
  if (terms.length) {
    const re = new RegExp(`(${terms.map(escapeRegex).join("|")})`, "gi");
    html = html.replace(re, "<mark>$1</mark>");
  }
  return html;
}

// Dedicated results pane for full-text message search (triggered on Enter).
export default function SearchResults({ query, onSearch, onJump, onClose }) {
  const { t } = useI18n();
  const [activeIndex, setActiveIndex] = useState(0);
  const paneRef = useRef(null);
  const resultRefs = useRef([]);
  const parsed = useMemo(() => parseSearchQuery(query), [query]);
  const suggestedFilter = parsed.filters.find((f) => f.type === "has") ?? parsed.filters.at(-1);
  function removeFilter(filter) {
    const remaining = parsed.filters.filter((f) => f !== filter);
    const next = [parsed.text, ...remaining.map((f) => `${f.type}:${f.value}`)].filter(Boolean).join(" ");
    if (next) onSearch(next);
    else onClose();
  }
  const {
    refetch,
    data,
    error,
    fetchNextPage,
    hasNextPage: hasMore,
    isFetchingNextPage: loadingMore,
    isPending: loading,
  } = useInfiniteQuery({
    queryKey: queryKeys.search(query),
    queryFn: ({ pageParam }) => api.searchMessages(query, pageParam),
    initialPageParam: 0,
    // Keep cached results available for a fast first paint, but refetch them
    // whenever this search is opened again so recent messages are included.
    staleTime: 0,
    getNextPageParam: (lastPage, pages) => lastPage.hasMore ? pages.length : undefined,
  });
  const results = useMemo(() => data?.pages.flatMap((page) => page.results || []) || [], [data]);
  const resultIndex = useMemo(
    () => new Map(results.map((result, index) => [result.id, index])),
    [results]
  );
  const groupedResults = useMemo(() => {
    const groups = [];
    const byConversation = new Map();
    results.forEach((result) => {
      const key = result.channelId || "unknown";
      let group = byConversation.get(key);
      if (!group) {
        group = {
          key,
          label: result.channelType === "dm" ? t("directMessage") : `#${result.channelName || t("unknown")}`,
          isChannel: result.channelType !== "dm",
          channelName: result.channelName || t("unknown"),
          results: [],
        };
        byConversation.set(key, group);
        groups.push(group);
      }
      group.results.push(result);
    });
    return groups;
  }, [results, t]);

  useEffect(() => {
    setActiveIndex(0);
    paneRef.current?.focus();
  }, [query]);

  useEffect(() => {
    resultRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  function onResultsKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (!results.length || event.target.closest("button:not(.search-result)")) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => {
        const delta = event.key === "ArrowDown" ? 1 : -1;
        return (index + delta + results.length) % results.length;
      });
      return;
    }
    if (event.key === "Enter" && results[activeIndex]) {
      event.preventDefault();
      onJump(results[activeIndex]);
    }
  }

  return (
    <main
      className="channel-view"
      ref={paneRef}
      data-testid="search-results-pane"
      tabIndex={-1}
      onKeyDown={onResultsKeyDown}
      aria-label={t("searchResults")}
    >
      <div className="channel-main">
        <header className="channel-header results-header" data-testid="search-results-header">
          <span className="ch-name">{t("search")}</span>
          <div className="search-chips">
            {parsed.filters.map((f) => (
              <SearchFilterChip key={f.type} filter={f} onRemove={() => removeFilter(f)} />
            ))}
            {parsed.text && <span className="search-chip-text">“{parsed.text}”</span>}
          </div>
          {!loading && !error && results.length > 0 && (
            <span className="search-result-count" data-testid="search-result-count">
              {t("searchResultCount").replace("{count}", String(results.length))}
            </span>
          )}
          <button className="ch-meta ch-meta-btn search-close-btn" data-testid="search-results-clear" onClick={onClose}>
            {t("clear")}
          </button>
        </header>

        <div className="messages search-results" data-testid="search-results">
          {loading ? (
            <div className="empty-state"><p>{t("searching")}</p></div>
          ) : error ? (
            <div className="empty-state"><h3>{t("searchFailed")}</h3><p>{error.message}</p><button className="btn-primary" onClick={() => refetch()}>{t("tryAgain")}</button></div>
          ) : results.length === 0 ? (
            <div className="empty-state">
              <SearchX size={36} strokeWidth={1.5} aria-hidden="true" />
              <h3>{t("noMessagesFound")}</h3>
              <p>{t("searchNoMatch").replace("{query}", `\u2068${query}\u2069`)}</p>
              {suggestedFilter && (parsed.text || parsed.filters.length > 1) ? (
                <button className="btn-primary" onClick={() => removeFilter(suggestedFilter)}>
                  {t("removeSearchFilter").replace("{filter}", filterChipLabel(suggestedFilter))}
                </button>
              ) : <p className="search-empty-hint">{t("searchSyntaxHint")} <code>in:channel</code>, <code>from:@user</code>, {t("or")} <code>has:file</code>.</p>}
            </div>
          ) : (
            <>
              {groupedResults.map((group) => (
                <section className="search-result-group" key={group.key} aria-label={group.label}>
                  <div className="search-result-group-title">
                    {group.isChannel ? <bdi dir="ltr">#{group.channelName}</bdi> : group.label}
                  </div>
                  {group.results.map((r) => {
                    const index = resultIndex.get(r.id);
                    return (
                      <button
                        key={r.id}
                        ref={(element) => { resultRefs.current[index] = element; }}
                        className={`search-result ${index === activeIndex ? "active" : ""}`}
                        data-testid="search-result"
                        data-search-index={index}
                        aria-current={index === activeIndex ? "true" : undefined}
                        tabIndex={index === activeIndex ? 0 : -1}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => onJump(r)}
                      >
                        <Avatar name={r.author?.displayName || "?"} src={r.author?.avatarUrl} size={36} />
                        <div className="content">
                          <div className="meta">
                            <span className="author"><bdi dir="auto">{r.author?.displayName || t("unknown")}</bdi></span>
                            <span className="activity-where">
                              {r.channelType === "dm" ? t("searchInDirectMessage") : t("searchInChannel").replace("{channel}", `\u2066${r.channelName}\u2069`)}
                              {r.parentId ? ` · ${t("inThread")}` : ""}
                            </span>
                            <span className="time">{formatDateTime(r.createdAt)}</span>
                          </div>
                          <div
                            className="body markdown"
                            dir="auto"
                            dangerouslySetInnerHTML={{ __html: snippet(r.body, parsed.text) }}
                          />
                          {r.attachments?.map((file, i) => (
                            <span key={i} className="result-file">
                              <PaperclipIcon size={14} aria-hidden="true" />
                              <bdi>{file.name}</bdi> · {formatSize(file.size)}
                            </span>
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </section>
              ))}
              {hasMore && (
                <button className="btn-secondary search-more" data-testid="search-load-more" disabled={loadingMore} onClick={() => fetchNextPage()}>
                  {loadingMore ? t("loading") : t("loadMoreResults")}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
