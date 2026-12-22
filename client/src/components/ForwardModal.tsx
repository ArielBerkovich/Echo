import { useMemo, useRef, useState } from "react";
import Avatar from "./Avatar.js";
import Composer from "./Composer.js";
import Message from "./Message.js";
import Modal from "./Modal.js";
import { Check, Plus, XIcon } from "lucide-react";
import useRecipientPickerKeyboard from "./useRecipientPickerKeyboard.js";
import { useI18n } from "../lib/i18n.js";

const MAX_DESTINATIONS = 10;
const MAX_VISIBLE_SEARCH_RESULTS = 20;

function destinationKey(destination) {
  return `${destination.kind}:${destination.id}`;
}

function fuzzyMatch(destination, query) {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return false;
  const label = typeof destination.label === "string" ? destination.label.toLowerCase() : "";
  const handle = typeof destination.handle === "string" ? destination.handle.toLowerCase() : "";
  return label.includes(normalizedQuery) || handle.includes(normalizedQuery);
}

function matchRank(destination, query) {
  const normalizedQuery = query.trim().toLowerCase();
  const label = typeof destination.label === "string" ? destination.label.toLowerCase() : "";
  const handle = typeof destination.handle === "string" ? destination.handle.toLowerCase() : "";
  if (label === normalizedQuery) return 0;
  if (label.startsWith(normalizedQuery)) return 1;
  if (label.includes(normalizedQuery)) return 2;
  return handle.startsWith(normalizedQuery) ? 3 : 4;
}

function labelFor(destination) {
  return destination.kind === "channel" ? `#${destination.label}` : destination.label;
}

function DestinationLabel({ destination }) {
  const label = labelFor(destination);
  return destination.kind === "channel" ? <bdi dir="ltr">{label}</bdi> : <bdi dir="auto">{label}</bdi>;
}

function resultId(destination) {
  return `forward-destination-${destinationKey(destination).replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

function DestinationIcon({ destination }) {
  if (destination.kind === "channel") {
    return <span className="forward-destination-icon" aria-hidden="true">{destination.icon}</span>;
  }
  return <Avatar name={destination.label} src={destination.avatarUrl} size={34} />;
}

function uniqueById(items) {
  const seen = new Set();
  return items.filter((item) => {
    if (!item?.id || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

// Recipient-first forwarding flow. Search and selection stay synchronous so
// keyboard input always acts on exactly what is visible.
export default function ForwardModal({ message, messages = [], channels = [], dms = [], users = [], customEmojis = [], channelId = "", channelType = "public", currentUserId = "", usersById = new Map(), renderMarkdown, emojiMap = {}, onAddCustomEmoji, onForward, onSuccess, onClose }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState([]);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState(null);
  const [searchFocused, setSearchFocused] = useState(true);
  const searchRef = useRef(null);
  const noteComposerRef = useRef(null);

  const destinationGroups = useMemo(() => {
    const channelItems = channels
      .filter((channel) => channel?.id && channel?.name && !channel.isArchived)
      .map((channel) => ({
      id: channel.id,
      kind: "channel",
      label: channel.name,
      handle: channel.type === "private" ? t("privateChannel") : t("mentionPublicChannel"),
      icon: channel.type === "private" ? "🔒" : "#",
      }));
    const dmItems = uniqueById(dms)
      .filter((dm) => dm?.id && dm.withUser?.id)
      .map((dm) => {
      const participants = (dm.participants || [dm.withUser]).filter((person) => person?.id && person.id !== currentUserId);
      const isGroup = dm.isGroup || participants.length > 1;
      const displayNameFor = (person) => {
        const directoryUser = users.find((user) => user.id === person.id);
        const name = person.displayName || person.username;
        return directoryUser?.deprecated || person.deprecated ? `${name} ${t("deprecatedLabel")}` : name;
      };
      return {
      id: dm.id,
      kind: "dm",
      userId: isGroup ? undefined : dm.withUser.id,
      label: participants.map(displayNameFor).join(", ") || t("directMessage"),
      handle: isGroup ? t("groupDm") : t("directMessage"),
      avatarUrl: !isGroup ? dm.withUser?.avatarUrl || null : null,
      username: !isGroup ? dm.withUser?.username || "" : "",
      isGroup,
      deprecated: !isGroup && !!(users.find((user) => user.id === dm.withUser.id)?.deprecated || dm.withUser.deprecated),
      };
      });
    const knownDmUserIds = new Set(dmItems.filter((dm) => !dm.isGroup).map((dm) => dm.userId));
    const people = uniqueById(users)
      .filter((user) => user?.id && user?.username && !knownDmUserIds.has(user.id))
      .map((user) => ({
        id: user.id,
        kind: "user",
        label: user.displayName || user.username || t("person"),
        deprecated: !!user.deprecated,
        handle: `@${user.username}`,
        avatarUrl: user.avatarUrl || null,
        username: user.username,
      }));
    return {
      all: [...channelItems, ...dmItems, ...people],
    };
  }, [channels, currentUserId, dms, t, users]);

  const hasQuery = Boolean(query.trim());
  const resultGroups = useMemo(() => {
    const matches = hasQuery
      ? destinationGroups.all
          .filter((destination) => fuzzyMatch(destination, query))
          .sort((left, right) => matchRank(left, query) - matchRank(right, query))
          .slice(0, MAX_VISIBLE_SEARCH_RESULTS)
      : [];

    if (!hasQuery) return [];

    return [
      { label: "channels", items: matches.filter((item) => item.kind === "channel") },
      { label: "peopleAndDirectMessages", items: matches.filter((item) => item.kind !== "channel") },
    ].filter((group) => group.items.length);
  }, [destinationGroups, hasQuery, query]);

  const flatResults = useMemo(() => resultGroups.flatMap((group) => group.items), [resultGroups]);
  const selectedKeys = useMemo(() => new Set(selected.map(destinationKey)), [selected]);
  const showResultList = searchFocused && hasQuery;
  const isSubmitting = status === "submitting";
  const disabled = !selected.length || isSubmitting;
  const noteChannel = useMemo(() => ({
    id: `forward-note-${message?.id || "message"}`,
    type: "dm",
    dmName: "the recipient",
  }), [message?.id]);

  const {
    activeIndex,
    activeOptionRef,
    handleKeyDown,
    setActiveIndex,
  } = useRecipientPickerKeyboard({
    items: flatResults,
    hasQuery,
    onSelect: (destination) => selectedKeys.has(destinationKey(destination))
      ? removeDestination(destination)
      : addDestination(destination),
    onTab: () => noteComposerRef.current?.focus(),
  });

  function addDestination(destination) {
    if (selectedKeys.has(destinationKey(destination)) || selected.length >= MAX_DESTINATIONS) return;
    setSelected((previous) => [...previous, destination]);
    setActiveIndex(0);
    requestAnimationFrame(() => searchRef.current?.focus());
  }

  function removeDestination(destination) {
    setSelected((previous) => previous.filter((item) => destinationKey(item) !== destinationKey(destination)));
    requestAnimationFrame(() => searchRef.current?.focus());
  }

  function handleSearchBlur() {
    requestAnimationFrame(() => {
      setSearchFocused(Boolean(searchRef.current?.closest(".forward-recipient-picker")?.contains(document.activeElement)));
    });
  }

  function handleSearchKeyDown(event) {
    if (event.key === "Escape" && query) {
      event.preventDefault();
      setQuery("");
      setActiveIndex(0);
      return;
    }
    handleKeyDown(event);
  }

  async function submit() {
    if (!selected.length || isSubmitting) return;
    setStatus("submitting");
    setError(null);
    try {
      for (const destination of selected) {
        for (const [index, message] of (messages.length ? messages : [message]).entries()) {
          await onForward(destination, { note: index === 0 ? note.trim() : "", destinationCount: selected.length, messageId: message.id });
        }
      }
      setStatus("success");
      onSuccess?.(selected);
      onClose();
    } catch (err) {
      setStatus("error");
      setError(err?.message || t("couldNotForwardMessage"));
    }
  }

  return (
    <Modal
      title={t("forwardTo")}
      className="forward-modal"
      closeClassName="forward-close"
      closeDisabled={isSubmitting}
      onPointerDownOutside={(event) => {
        if (event.target instanceof Element && event.target.closest(".text-viewer-backdrop")) {
          event.preventDefault();
        }
      }}
      onClose={onClose}
    >
      <div className="forward-dialog" data-testid="forward-modal">
        <div className="forward-content">
          <section className="forward-recipient-picker" aria-labelledby="forward-recipient-heading">
            <div className="forward-destination-heading">
              <div>
                <strong id="forward-recipient-heading">{t("sendTo")}</strong>
                {selected.length > 0 && <span>{t("recipientsSelected").replace("{count}", String(selected.length))}</span>}
              </div>
              <small>{t("recipientsLimit").replace("{count}", String(selected.length)).replace("{max}", String(MAX_DESTINATIONS))}</small>
            </div>

            {selected.length > 0 && (
              <div className="forward-selected-chips" aria-label={t("selectedRecipients")}>
                {selected.map((destination) => (
                  <span className="forward-chip" key={destinationKey(destination)}>
                    <span className={destination.kind === "channel" ? "forward-channel-label" : undefined}><DestinationLabel destination={destination} />{(destination.kind === "user" || destination.kind === "dm") && destination.deprecated && <> <span className="deprecated-label">{t("deprecatedLabel")}</span></>}</span>
                    <button type="button" className="chip-remove" aria-label={t("removeRecipient").replace("{recipient}", labelFor(destination))} onClick={() => removeDestination(destination)} disabled={isSubmitting}>
                      <XIcon size={13} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <input
              ref={searchRef}
              className={`people-filter forward-destination-search${showResultList ? " has-results" : ""}`}
              data-testid="forward-search"
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onFocus={() => setSearchFocused(true)}
              onBlur={handleSearchBlur}
              onKeyDown={handleSearchKeyDown}
              placeholder={t("searchPeopleAndChannels")}
              autoFocus
              disabled={!destinationGroups.all.length || isSubmitting}
              aria-label={t("searchPeopleAndChannels")}
              role="combobox"
              aria-autocomplete="list"
              aria-controls="forward-destination-list"
              aria-expanded={showResultList && flatResults.length > 0}
              aria-activedescendant={flatResults[activeIndex] ? resultId(flatResults[activeIndex]) : undefined}
            />

            {showResultList && (flatResults.length > 0 || hasQuery || selected.length > 0) && (
              <div id="forward-destination-list" className="forward-destination-list" data-testid="forward-destination-list" role="listbox" aria-label={t("recipientSearchResults")}>
                {!flatResults.length && hasQuery ? (
                  <div className="people-empty">{t("noRecipientsMatch").replace("{query}", query.trim())}</div>
                ) : resultGroups.map((group) => (
                  <section className="forward-result-group" key={group.label} aria-label={t(group.label as never)}>
                    {hasQuery && <div className="forward-result-group-label">{t(group.label as never)}</div>}
                    {group.items.map((destination) => {
                      const index = flatResults.indexOf(destination);
                      const isSelected = selectedKeys.has(destinationKey(destination));
                      const atLimit = selected.length >= MAX_DESTINATIONS && !isSelected;
                      return (
                        <button
                          type="button"
                          id={resultId(destination)}
                          ref={(element) => {
                            if (element && activeIndex === index) activeOptionRef.current = element;
                          }}
                          className={`forward-destination-row ${isSelected ? "selected" : ""} ${activeIndex === index ? "keyboard-active" : ""}`}
                          key={destinationKey(destination)}
                          role="option"
                          aria-pressed={isSelected}
                          aria-selected={isSelected}
                          tabIndex={-1}
                          disabled={isSubmitting || atLimit}
                          onMouseEnter={() => setActiveIndex(index)}
                          onClick={() => isSelected ? removeDestination(destination) : addDestination(destination)}
                        >
                          <DestinationIcon destination={destination} />
                          <span className="forward-destination-copy">
                            <strong className={destination.kind === "channel" ? "forward-channel-label" : undefined}><DestinationLabel destination={destination} />{(destination.kind === "user" || destination.kind === "dm") && destination.deprecated && <> <span className="deprecated-label">{t("deprecatedLabel")}</span></>}</strong>
                            <small>{destination.handle}</small>
                          </span>
                          <span className="forward-selection-indicator" aria-hidden="true">{isSelected ? <Check size={14} strokeWidth={2.5} /> : <Plus size={14} strokeWidth={2.5} />}</span>
                        </button>
                      );
                    })}
                  </section>
                ))}
              </div>
            )}
          </section>

          <div className="forward-note-field" data-testid="forward-note-field">
            <Composer
              ref={noteComposerRef}
              key={noteChannel.id}
              channel={noteChannel}
              users={users}
              channels={channels}
              customEmojis={customEmojis}
              onAddCustomEmoji={onAddCustomEmoji}
              onDraftChange={(value) => setNote(value.slice(0, 2000))}
              onError={setError}
              onSend={submit}
              sendDisabled={disabled}
              allowEmptySend
              sendAriaLabel={t("forwardMessage")}
              sendTitle={t("forwardMessage")}
              sendTestId="forward-send-selected"
              placeholder={t("addForwardContext")}
              showSchedule={false}
              showSend
              showAttachments={false}
              disabled={isSubmitting}
            />
          </div>

          <section className="forward-source-card" aria-label={messages.length > 1 ? `${messages.length} selected messages` : t("forwardedMessageLabel")}>
            {messages.length > 1 && <strong className="forward-batch-heading">{messages.length} messages in conversation order</strong>}
            {(messages.length ? messages : [message]).map((source) => <Message
              key={source.id}
              m={source}
              channelId={channelId}
              channelType={channelType}
              grouped={false}
              highlighted={false}
              currentUserId={currentUserId}
              usersById={usersById}
              renderMarkdown={renderMarkdown || ((body) => body)}
              emojiMap={emojiMap}
              canJumpToForward={() => false}
              saved={false}
              onToggleSave={() => {}}
              editing={null}
              menuOpen={false}
              pickerOpen={false}
              onReact={() => {}}
              onToggleReaction={() => {}}
              onOpenThread={() => {}}
              onQuote={() => {}}
              onJump={() => {}}
              onToggleMenu={() => {}}
              onCloseMenu={() => {}}
              onStartEdit={() => {}}
              onDelete={() => {}}
              onEditChange={() => {}}
              onEditSave={() => {}}
              onEditCancel={() => {}}
              showActions={false}
              onTogglePin={() => {}}
              onIssuePasswordHelp={() => {}}
              canPin={false}
              canQuote={false}
            />)}
          </section>

          <div className="forward-live-region" aria-live="polite">
            {error && <div className="error forward-error" role="alert">{error}</div>}
          </div>
        </div>

      </div>
    </Modal>
  );
}
