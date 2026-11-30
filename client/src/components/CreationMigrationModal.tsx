import { useEffect, useState } from "react";
import { LockIcon, UserIcon } from "lucide-react";
import { api } from "../api.js";
import Modal from "./Modal.js";
import { useI18n } from "../lib/i18n.js";

export default function CreationMigrationModal({
  kind,
  newAccount,
  onAuthed,
  onClose,
}) {
  const { t, translateError } = useI18n();
  const [oldUsername, setOldUsername] = useState("");
  const [oldPassword, setOldPassword] = useState("");
  const [targetUsername, setTargetUsername] = useState(newAccount?.username || "");
  const [targetLabel, setTargetLabel] = useState("");
  const [birthdayDate, setBirthdayDate] = useState("");
  const [organizationStartDate, setOrganizationStartDate] = useState("");
  const [showMigration, setShowMigration] = useState(kind === "local");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function completeAuthentication(result) {
    if (kind === "rhsso") {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}`
      );
    }
    onAuthed(result);
  }

  useEffect(() => {
    if (kind !== "rhsso") return;
    let cancelled = false;
    setBusy(true);
    api.migrationStatus()
      .then(({ target }) => {
        if (cancelled) return;
        setTargetUsername(target?.username || "");
        setTargetLabel(target?.identityLabel || target?.username || "");
      })
      .catch((err) => {
        if (!cancelled) setError(translateError(err.message));
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [kind]);

  async function migrate() {
    setError("");
    setBusy(true);
    try {
      if (kind === "local") {
        await api.startMigration({
          oldUsername,
          oldPassword,
          targetType: "local",
        });
        completeAuthentication(await api.confirmMigration({
          username: newAccount.username,
          password: newAccount.password,
        }));
        return;
      }
      await api.attachMigrationSource({ oldUsername, oldPassword });
      completeAuthentication(await api.confirmMigration({}));
    } catch (err) {
      setError(translateError(err.message));
      setBusy(false);
    }
  }

  async function createRhssoAccount() {
    setError("");
    setBusy(true);
    try {
      completeAuthentication(await api.createRhssoUser({ birthdayDate, organizationStartDate }));
    } catch (err) {
      setError(translateError(err.message));
      setBusy(false);
    }
  }

  const title = kind === "rhsso" ? t("migrationCreateEchoAccount") : t("migrationBringHistory");

  return (
    <Modal
      title={title}
      className="auth-creation-modal"
      backdropClassName="auth-creation-backdrop"
      closeDisabled={kind === "rhsso"}
      showHeader={false}
      showClose={kind === "local"}
      testId="creation-migration-modal"
      onClose={onClose}
    >
        <h2 id="creation-migration-title">
          {title}
        </h2>
        {kind === "rhsso" && !showMigration ? (
          <>
            <p>
              {t("migrationSignedInAs").replace("{identity}", targetLabel || t("migrationYourRhssoIdentity"))}
            </p>
            <label className="field">
              <span>{t("birthdayDate")}</span>
              <input className="auth-date-input" type="date" required max={new Date().toISOString().slice(0, 10)} value={birthdayDate} onChange={(event) => setBirthdayDate(event.target.value)} />
            </label>
            <label className="field">
              <span>{t("organizationStartDate")}</span>
              <input className="auth-date-input" type="date" required max={new Date().toISOString().slice(0, 10)} value={organizationStartDate} onChange={(event) => setOrganizationStartDate(event.target.value)} />
            </label>
            {error ? <span className="field-hint error small">{error}</span> : null}
            <div className="creation-choice-actions">
              <button
                type="button"
                className="btn-primary"
                disabled={busy || !birthdayDate || !organizationStartDate}
                onClick={() => setShowMigration(true)}
              >
                {t("migrationBringOldHistory")}
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={busy || !birthdayDate || !organizationStartDate}
                onClick={createRhssoAccount}
              >
                {busy ? <span className="spinner" /> : t("migrationCreateNewAccount")}
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              {t("migrationCredentialsHint")}
            </p>
            <label className="field">
              <span>{t("migrationOldUsername")}</span>
              <div className="input-wrap">
                <UserIcon size={17} />
                <input
                  value={oldUsername}
                  onChange={(event) => setOldUsername(event.target.value)}
                  autoComplete="username"
                  placeholder={t("migrationOldEchoUsername")}
                  autoFocus
                />
              </div>
            </label>
            <label className="field">
              <span>{t("migrationOldPassword")}</span>
              <div className="input-wrap">
                <LockIcon size={17} />
                <input
                  value={oldPassword}
                  onChange={(event) => setOldPassword(event.target.value)}
                  type="password"
                  autoComplete="current-password"
                  placeholder={t("migrationOldEchoPassword")}
                />
              </div>
            </label>
            {kind === "rhsso" ? (
              <label className="field">
                <span>{t("migrationRhssoUsername")}</span>
                <div className="input-wrap">
                  <UserIcon size={17} />
                  <input
                    value={targetUsername}
                    readOnly
                    autoComplete="username"
                    aria-describedby="rhsso-username-help"
                  />
                </div>
                <span id="rhsso-username-help" className="field-hint">
                  {t("migrationRhssoUsernameHint")}
                </span>
              </label>
            ) : null}
            {error ? <span className="field-hint error small">{error}</span> : null}
            <div className="creation-choice-actions">
              <button
                type="button"
                className="btn-primary"
                disabled={busy || !oldUsername || !oldPassword || !targetUsername}
                onClick={migrate}
              >
                {busy ? <span className="spinner" /> : t("migrationKeepHistory")}
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={kind === "rhsso" ? () => setShowMigration(false) : onClose}
              >
                {t("back")}
              </button>
            </div>
          </>
        )}
    </Modal>
  );
}
