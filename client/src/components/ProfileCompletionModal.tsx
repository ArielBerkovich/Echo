import { useState } from "react";
import { api } from "../api.js";
import { useI18n } from "../lib/i18n.js";
import Modal from "./Modal.js";

export default function ProfileCompletionModal({ user, workspaceName, onCompleted }) {
  const { t, translateError } = useI18n();
  const [birthdayDate, setBirthdayDate] = useState(
    user.birthday && user.birthYear != null ? `${user.birthYear}-${user.birthday}` : ""
  );
  const [organizationStartDate, setOrganizationStartDate] = useState(user.organizationStartDate || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const latestDate = new Date().toISOString().slice(0, 10);

  async function save(event) {
    event.preventDefault();
    if (!birthdayDate || !organizationStartDate || busy) return;
    setBusy(true);
    setError("");
    try {
      const { user: updated } = await api.updateProfile({
        birthday: birthdayDate.slice(5),
        birthYear: Number(birthdayDate.slice(0, 4)),
        organizationStartDate,
      });
      onCompleted(updated);
    } catch (err) {
      setError(translateError(err.message));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={t("profileCompletionTitle")}
      className="profile-completion-modal"
      backdropClassName="profile-completion-backdrop"
      closeDisabled
      showClose={false}
      testId="profile-completion-modal"
      onClose={() => {}}
    >
      <p className="settings-hint profile-completion-description">
        {t("profileCompletionDescription").replace("{organization}", workspaceName?.trim() || t("theOrganization"))}
      </p>
      <form onSubmit={save} className="profile-completion-form">
        <label className="settings-birthday-picker">
          {t("birthdayDate")}
          <input
            className="settings-input"
            type="date"
            min="1000-01-01"
            max={latestDate}
            autoComplete="bday"
            required
            disabled={busy}
            value={birthdayDate}
            onChange={(event) => setBirthdayDate(event.target.value)}
          />
        </label>
        <label className="settings-birthday-picker">
          {t("profileCompletionOrganizationStartDate").replace("{organization}", workspaceName?.trim() || t("theOrganization"))}
          <input
            className="settings-input"
            type="date"
            min="1000-01-01"
            max={latestDate}
            required
            disabled={busy}
            value={organizationStartDate}
            onChange={(event) => setOrganizationStartDate(event.target.value)}
          />
        </label>
        {error && <div className="error" role="alert">{error}</div>}
        <button type="submit" className="btn-primary" disabled={busy || !birthdayDate || !organizationStartDate}>
          {busy ? <span className="spinner" /> : t("profileCompletionContinue")}
        </button>
      </form>
    </Modal>
  );
}
