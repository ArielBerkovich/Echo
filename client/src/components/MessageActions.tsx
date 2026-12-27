import { useEffect, useState } from "react";
import { api } from "../api.js";

export default function MessageActions({ channelId, messageId, actions, canInteract }) {
  const [items, setItems] = useState(actions.items);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");

  useEffect(() => setItems(actions.items), [actions]);

  async function respond(actionId, decision) {
    if (pending) return;
    setPending(`${actionId}:${decision}`);
    setError("");
    try {
      const result = await api.respondToMessageAction(channelId, messageId, actionId, decision);
      if (result.actions) setItems(result.actions.items);
    } catch (cause) {
      setError(cause.message || "Could not record this response.");
    } finally {
      setPending("");
    }
  }

  return (
    <div className="message-action-request" data-testid={`message-actions-${messageId}`}>
      {items.map(item => (
        <div className="message-action-item" key={item.id}>
          <div className="message-action-copy">
            <strong>{item.label}</strong>
            {item.details && <span>{item.details}</span>}
          </div>
          <div className="message-action-buttons">
            {(item.buttons ?? [
              { id: "approved", label: item.buttonLabel || "Approve", style: "primary" },
              { id: "declined", label: item.declineButtonLabel || "Decline", style: "danger" },
            ]).map(button => (
              <ActionButton key={button.id} item={item} button={button} pending={pending} canInteract={canInteract} onRespond={respond} />
            ))}
          </div>
        </div>
      ))}
      {error && <span className="message-action-error" role="alert">{error}</span>}
    </div>
  );
}

function ActionButton({ item, button, pending, canInteract, onRespond }) {
  const { id: decision, label, style } = button;
  const saving = pending === `${item.id}:${decision}`;
  const selected = item.response?.value === decision;
  const description = selected ? ` — selected by ${item.response.displayName}` : "";

  return (
    <button
      type="button"
      className={`message-action-button message-action-${style}${selected ? " is-selected" : ""}`}
      aria-label={`${label}: ${item.label}${description}`}
      aria-pressed={selected}
      aria-busy={saving}
      data-alternate-label={saving ? label : "Saving…"}
      disabled={!canInteract || !!pending || !!item.response}
      onClick={() => onRespond(item.id, decision)}
    >
      <span>{saving ? "Saving…" : label}</span>
    </button>
  );
}
