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
            <ActionButton item={item} decision="approved" pending={pending} canInteract={canInteract} onRespond={respond} />
            <ActionButton item={item} decision="declined" pending={pending} canInteract={canInteract} onRespond={respond} />
          </div>
        </div>
      ))}
      {error && <span className="message-action-error" role="alert">{error}</span>}
    </div>
  );
}

function ActionButton({ item, decision, pending, canInteract, onRespond }) {
  const isApproval = decision === "approved";
  const label = isApproval ? item.buttonLabel || "Approve" : item.declineButtonLabel || "Decline";
  const selected = item.response?.value === decision;
  const description = selected ? ` — ${decision} by ${item.response.displayName}` : "";
  const variant = isApproval ? "approve" : "decline";

  return (
    <button
      type="button"
      className={`message-action-button message-action-${variant}${selected ? " is-selected" : ""}`}
      aria-label={`${label}: ${item.label}${description}`}
      aria-pressed={selected}
      disabled={!canInteract || !!pending || !!item.response}
      onClick={() => onRespond(item.id, decision)}
    >
      {pending === `${item.id}:${decision}` ? "Saving…" : label}
    </button>
  );
}
