import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api.js";
import Modal from "./Modal.js";
import { useI18n } from "../lib/i18n.js";

export const honorsNotificationsKey = ["honors", "notifications"] as const;

function artworkUrl(award) {
  return `data:image/svg+xml,${encodeURIComponent(award.medal.artwork)}`;
}

export default function HonorsNotifications({ userId }) {
  const { language } = useI18n();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState(null);
  const [acknowledging, setAcknowledging] = useState(false);
  const [error, setError] = useState("");
  const key = [...honorsNotificationsKey, userId];
  const { data } = useQuery({ queryKey: key, queryFn: api.getHonorsNotifications });
  const next = data?.awards?.[0];

  async function acknowledge(award) {
    setAcknowledging(true);
    setError("");
    try {
      await api.dismissHonorsNotification(award._id);
      queryClient.setQueryData(key, (current) => current && ({
        ...current, awards: current.awards.filter((item) => item._id !== award._id),
      }));
      void queryClient.invalidateQueries({ queryKey: key });
    } catch {
      setError("Could not mark this notification as seen.");
    } finally {
      setAcknowledging(false);
    }
  }

  useEffect(() => {
    function open(event) {
      const award = event.detail;
      if (String(award?.recipient) !== String(userId) || !award.medal) return;
      setSelected(award);
      void acknowledge(award);
    }
    function hideRevoked(event) {
      setSelected((award) => award?._id === event.detail?.awardId ? null : award);
    }
    window.addEventListener("echo:honors-open", open);
    window.addEventListener("echo:honors-revoked", hideRevoked);
    return () => {
      window.removeEventListener("echo:honors-open", open);
      window.removeEventListener("echo:honors-revoked", hideRevoked);
    };
  }, [userId, queryClient]);

  return <>
    {next && !selected && <aside className="honors-notification" aria-label="Medal notification">
      <img src={artworkUrl(next)} alt="" />
      <div className="honors-notification-copy">
        <strong role="status">You received {next.medal.name}</strong>
        {next.awardedBy?.displayName && <span>Awarded by {next.awardedBy.displayName}</span>}
        {next.recognitionMessage && <p dir="auto">{next.recognitionMessage}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="honors-notification-actions">
          <button type="button" className="btn-primary" disabled={acknowledging} onClick={() => { setSelected(next); void acknowledge(next); }}>View medal</button>
          <button type="button" className="btn-secondary" disabled={acknowledging} onClick={() => void acknowledge(next)}>Dismiss</button>
        </div>
      </div>
    </aside>}
    {selected && <Modal title={selected.medal.name} className="honors-dialog" backdropClassName="honors-designer-overlay" onClose={() => setSelected(null)}>
      <img className="honors-detail-art" src={artworkUrl(selected)} alt="" />
      {selected.medal.description && <p>{selected.medal.description}</p>}
      {selected.recognitionMessage && <blockquote dir="auto">{selected.recognitionMessage}</blockquote>}
      <div className="honors-detail-meta">
        {selected.awardedBy?.displayName && <>Awarded by {selected.awardedBy.displayName} · </>}
        {new Intl.DateTimeFormat(language, { dateStyle: "long" }).format(new Date(selected.awardedAt))}
      </div>
    </Modal>}
  </>;
}
