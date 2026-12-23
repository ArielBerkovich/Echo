import ChannelStarButton from "./ChannelStarButton.js";
import { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeftIcon, ExternalLinkIcon, PanelsTopLeft, RotateCwIcon } from "lucide-react";
import { api } from "../api.js";
import { useI18n } from "../lib/i18n.js";
import { normalizeChannelNameInput } from "../lib/formSchemas.js";
import Modal, { ModalActions } from "./Modal.js";
import ConfirmDialog from "./ConfirmDialog.js";
import { Button } from "./Button.js";
import { Input } from "./Input.js";

function NativeApp({ channel, userId }) {
  const { t } = useI18n();
  const container = useRef(null);
  const requestKey = useRef(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [browserState, setBrowserState] = useState({
    url: channel.appUrl,
    canGoBack: false,
    loading: true,
  });

  useLayoutEffect(() => {
    const desktop = window.echoDesktopApps;
    if (!desktop) return;
    const key = crypto.randomUUID();
    requestKey.current = key;
    setError("");
    setBrowserState({ url: channel.appUrl, canGoBack: false, loading: true });
    let failed = false;
    let disposed = false;
    let previousBounds = "";
    let timer;

    function showError(message) {
      if (disposed) return;
      failed = true;
      desktop.setBounds(key, null);
      setError(message);
      setBrowserState(previous => ({ ...previous, loading: false }));
    }

    const unsubscribeError = desktop.onError((id, message) => {
      if (id === key) showError(message);
    });
    const unsubscribeState = desktop.onState((id, state) => {
      if (id === key && !disposed) setBrowserState(state);
    });

    function updateBounds() {
      const node = container.current;
      if (!node || failed || disposed) return;
      const rect = node.getBoundingClientRect();
      // Native views sit above the DOM. Hide the view when Echo opens a dialog
      // or menu over it, and restore it when the overlay is dismissed.
      const overlay = document.querySelector('[role="dialog"], [aria-modal="true"], [role="menu"], .search-dropdown, .wt-overlay');
      const covered = overlay || [0.05, 0.5, 0.95].some(x => [0.05, 0.5, 0.95].some(y => {
        const hit = document.elementFromPoint(rect.left + rect.width * x, rect.top + rect.height * y);
        return hit && !node.contains(hit);
      }));
      const scale = desktop.getZoomFactor();
      const bounds = covered || document.hidden || !rect.width || !rect.height ? null : {
        x: rect.left * scale,
        y: rect.top * scale,
        width: rect.width * scale,
        height: rect.height * scale,
      };
      const serialized = JSON.stringify(bounds);
      if (serialized !== previousBounds) {
        previousBounds = serialized;
        desktop.setBounds(key, bounds);
      }
    }

    desktop.open({ key, url: channel.appUrl, userId }).then(() => {
      if (disposed) return;
      updateBounds();
      timer = window.setInterval(updateBounds, 80);
    }).catch(error => showError(error.message));
    const observer = new MutationObserver(updateBounds);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-expanded", "aria-hidden", "data-state"] });
    window.addEventListener("resize", updateBounds);
    document.addEventListener("visibilitychange", updateBounds);

    return () => {
      disposed = true;
      clearInterval(timer);
      observer.disconnect();
      window.removeEventListener("resize", updateBounds);
      document.removeEventListener("visibilitychange", updateBounds);
      unsubscribeError();
      unsubscribeState();
      requestKey.current = null;
      desktop.close(key);
    };
  }, [channel.id, channel.appUrl, userId, revision]);

  let externalUrl = channel.appUrl;
  try {
    const current = new URL(browserState.url);
    if (current.protocol === "https:") externalUrl = current.href;
  } catch { /* Keep the configured URL when navigation fails. */ }

  function reload() {
    if (error) setRevision(previous => previous + 1);
    else window.echoDesktopApps.command(requestKey.current, "reload");
  }

  return <>
    <div className="app-channel-frame-wrap" ref={container} data-testid="app-channel-native-area">
      {error && <div className="app-channel-blocked" role="alert">
        <h2>{t("appChannelLoadFailed")}</h2>
        <p>{error}</p>
        <Button onClick={reload}>{t("appChannelReload")}</Button>
      </div>}
    </div>
    <footer className="app-channel-toolbar">
      <div className="app-channel-navigation">
        <button type="button" title={t("appChannelBack")} aria-label={t("appChannelBack")} disabled={!browserState.canGoBack || !!error} onClick={() => window.echoDesktopApps.command(requestKey.current, "back")}><ArrowLeftIcon size={16} /></button>
        <button type="button" title={t("appChannelReload")} aria-label={t("appChannelReload")} onClick={reload}><RotateCwIcon size={16} /></button>
        <bdi className="app-channel-origin">{new URL(externalUrl).origin}</bdi>
      </div>
      <a href={externalUrl} target="_blank" rel="noopener noreferrer"><ExternalLinkIcon size={14} /> {t("appChannelOpenExternally")}</a>
    </footer>
  </>;
}

export default function AppChannelView({ channel, user, enabled = true, isChannelStarred, onToggleChannelStarred, onJoin, onLeave, onDeleteChannel, onChannelUpdated, onAddPeople }) {
  const { t, translateError } = useI18n();
  const isMember = (channel.members || []).includes(user.id);
  const isCreator = channel.createdBy === user.id;
  const canRename = isCreator || (channel.managers || []).includes(user.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [action, setAction] = useState(null);
  const [name, setName] = useState(channel.name);

  async function perform(operation) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await operation();
      setAction(null);
    } catch (err) {
      setError(translateError(err.message));
    } finally {
      setBusy(false);
    }
  }

  if (!window.echoDesktopApps || channel.isArchived) return null;
  if (!enabled) return <main className="empty-pane"><p>{t("appChannelsFeatureDisabled")}</p></main>;

  return <main className="app-channel-view" data-testid="app-channel-view">
    <header className="channel-header app-channel-header">
      {isMember && <ChannelStarButton channel={channel} isChannelStarred={isChannelStarred} onToggleChannelStarred={onToggleChannelStarred} />}
      <strong className="ch-name"><PanelsTopLeft size={18} /> <bdi>{channel.name}</bdi></strong>
      <div className="app-channel-actions">
        {canRename && <Button variant="subtle" disabled={busy} onClick={() => { setName(channel.name); setError(""); setAction("rename"); }}>{t("edit")} {t("channelName")}</Button>}
        {isCreator && <Button variant="subtle" disabled={busy} onClick={() => setAction("delete")}>{t("deleteChannel")}</Button>}
        {isMember && channel.appVisibility === "private" && <Button variant="subtle" disabled={busy} onClick={onAddPeople}>{t("addPeople")}</Button>}
        {isMember && <Button variant="subtle" disabled={busy} onClick={() => perform(() => onLeave(channel))}>{t("leaveChannel")}</Button>}
        {!isMember && (channel.appVisibility === "public" || isCreator) && <Button variant="primary" disabled={busy} onClick={() => perform(() => onJoin(channel))}>{t("joinChannel")}</Button>}
      </div>
    </header>
    {error && action !== "rename" && <p className="app-channel-error" role="alert">{error}</p>}
    {isMember && channel.appUrl ? <NativeApp channel={channel} userId={user.id} /> : <div className="app-channel-join">
      <p>{t(isMember ? "appChannelLoadFailed" : "appChannelJoinHint")}</p>
    </div>}
    {action === "rename" && <Modal title={t("channelName")} onClose={() => setAction(null)}>
      <form onSubmit={event => {
        event.preventDefault();
        void perform(async () => {
          const { channel: updated } = await api.setChannelInfo(channel.id, { name });
          onChannelUpdated(updated);
        });
      }}>
        <label className="field"><span className="field-label">{t("channelName")}</span><Input autoFocus value={name} maxLength={64} onChange={event => setName(normalizeChannelNameInput(event.target.value))} /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <ModalActions>
          <Button onClick={() => setAction(null)}>{t("cancel")}</Button>
          <Button type="submit" variant="primary" disabled={busy || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name) || name === "general" || name === channel.name}>{t("save")}</Button>
        </ModalActions>
      </form>
    </Modal>}
    {action === "delete" && <ConfirmDialog
      title={t("deleteChannel")}
      message={t("appChannelDeleteHint")}
      confirmLabel={t("deleteChannel")}
      danger
      onCancel={() => setAction(null)}
      onConfirm={() => perform(() => onDeleteChannel(channel))}
    />}
  </main>;
}
