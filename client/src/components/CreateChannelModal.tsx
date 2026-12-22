import { useEffect, useRef, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { Check, Globe2, LockKeyhole } from "lucide-react";
import Modal, { ModalActions } from "./Modal.js";
import { Button } from "./Button.js";
import { channelSchema, normalizeChannelNameInput } from "../lib/formSchemas.js";
import { Input, InputShell } from "./Input.js";
import { useI18n } from "../lib/i18n.js";

// "Create a channel" dialog with a name field and public/private choice.
export default function CreateChannelModal({ onCreate, onClose, appChannelsEnabled = true }) {
  const { t, translateError } = useI18n();
  const [error, setError] = useState(null);
  const [isApp, setIsApp] = useState(false);
  const inputRef = useRef(null);
  const {
    register,
    handleSubmit,
    setValue,
    control,
    formState: { errors, isSubmitting },
  } = useForm({
    mode: "onChange",
    resolver: zodResolver(channelSchema),
    defaultValues: {
      name: "",
      type: "public",
      readOnly: false,
      appUrl: "",
    },
  });
  const name = useWatch({ control, name: "name" }) || "";
  const type = useWatch({ control, name: "type" }) || "public";
  const readOnly = !!useWatch({ control, name: "readOnly" });
  const appUrl = useWatch({ control, name: "appUrl" }) || "";
  const nameField = register("name");
  const typeField = register("type");
  const readOnlyField = register("readOnly");

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function focusNameOnOpen(event) {
    event.preventDefault();
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  const submit = handleSubmit(async (values) => {
    setError(null);
    if (isApp) {
      try {
        const url = new URL(values.appUrl.trim());
        if (url.protocol !== "https:" || url.username || url.password || url.href.length > 2048) throw new Error();
        values.appUrl = url.href;
      } catch {
        setError(t("appChannelInvalidUrl"));
        return;
      }
    }
    try {
      await onCreate(values.name, values.type, !!values.readOnly, values.appUrl, isApp);
      onClose();
    } catch (err) {
      setError(translateError(err.message));
    }
  });

  return (
    <Modal
      title={t("createChannelDialogTitle")}
      className="create-channel-modal"
      onClose={onClose}
      onOpenAutoFocus={focusNameOnOpen}
    >
      <form data-testid="create-channel-modal" onSubmit={submit}>
        <div className="create-channel-fields">
          <label className="field">
            <span className="field-label">{t("channelName")}</span>
            <InputShell className="name-input">
              <span className="name-prefix">{isApp ? "▣" : type === "private" ? "🔒" : "#"}</span>
              <Input
                data-testid="create-channel-name"
                {...nameField}
                ref={(el) => {
                  nameField.ref(el);
                  inputRef.current = el;
                }}
                value={name}
                onChange={(e) => {
                  setError(null);
                  setValue("name", normalizeChannelNameInput(e.target.value), {
                    shouldDirty: true,
                    shouldValidate: true,
                  });
                }}
                onKeyDown={(e) => {
                  if (e.key !== "_" && e.key !== "-") return;
                  const start = e.currentTarget.selectionStart ?? 0;
                  const end = e.currentTarget.selectionEnd ?? start;
                  const nextValue = `${name.slice(0, start)}${e.key}${name.slice(end)}`;
                  if (e.key === "_" || nextValue.includes("--")) {
                    e.preventDefault();
                  }
                }}
                onBlur={nameField.onBlur}
                placeholder={t("channelNameExample")}
                maxLength={64}
              />
            </InputShell>
            {errors.name && (
              <span className="field-hint error small">
                {translateError(errors.name.message)}
              </span>
            )}
          </label>

          <fieldset className="field visibility-field">
            <legend className="field-label">{t("channelAccessQuestion")}</legend>
            <div className="visibility">
              <label className={`visibility-option ${type === "public" ? "selected" : ""}`}>
                <input
                  {...typeField}
                  type="radio"
                  value="public"
                  checked={type === "public"}
                  onChange={() => {
                    setError(null);
                    setValue("type", "public", { shouldDirty: true, shouldValidate: true });
                  }}
                />
                <span className="vo-icon public"><Globe2 size={18} strokeWidth={1.8} /></span>
                <div className="vo-body">
                  <div className="vo-title">{t("channelVisibilityPublic")}</div>
                  <div className="vo-desc">{t(isApp ? "appChannelPublicHint" : "publicChannelHint")}</div>
                </div>
                <span className="vo-check"><Check size={15} strokeWidth={2.5} /></span>
              </label>
              <label className={`visibility-option ${type === "private" ? "selected" : ""}`}>
                <input
                  {...typeField}
                  type="radio"
                  value="private"
                  checked={type === "private"}
                  onChange={() => {
                    setError(null);
                    setValue("type", "private", { shouldDirty: true, shouldValidate: true });
                  }}
                />
                <span className="vo-icon private"><LockKeyhole size={18} strokeWidth={1.8} /></span>
                <div className="vo-body">
                  <div className="vo-title">{t("channelVisibilityPrivate")}</div>
                  <div className="vo-desc">{t("privateChannelHint")}</div>
                </div>
                <span className="vo-check"><Check size={15} strokeWidth={2.5} /></span>
              </label>
            </div>
            {!isApp && <p className="visibility-note">{t("channelVisibilityNote")}</p>}
          </fieldset>

          <section className="channel-advanced-options">
            <div className="channel-advanced-panel">
              <div className="channel-advanced-row">
                <label className={`channel-readonly-toggle${isApp ? " is-disabled" : readOnly ? " is-enabled" : ""}`}>
                  <input
                    {...readOnlyField}
                    type="checkbox"
                    data-testid="create-channel-readonly-toggle"
                    aria-label={t("managersOnly")}
                    disabled={isApp}
                    checked={!isApp && readOnly}
                  />
                  <span className="channel-readonly-switch" aria-hidden="true">
                    <span className="channel-readonly-switch-thumb" />
                  </span>
                  <span className="channel-readonly-toggle-copy">
                    <span>{t("managersOnly")}</span>
                    <span className="channel-readonly-toggle-state">{isApp ? t("appChannelUnavailable") : readOnly ? t("on") : t("off")}</span>
                  </span>
                </label>
                <p className="channel-advanced-hint">{isApp ? t("appChannelNoPosting") : t("managersOnlyPostingHint")}</p>
              </div>
              {window.echoDesktopApps && appChannelsEnabled && <>
                <div className="channel-advanced-row">
                  <label className={`channel-readonly-toggle${isApp ? " is-enabled" : ""}`}>
                    <input
                      type="checkbox"
                      data-testid="create-channel-app-toggle"
                      aria-label={t("appChannelToggle")}
                      checked={isApp}
                      onChange={(event) => {
                        const enabled = event.target.checked;
                        setError(null);
                        setIsApp(enabled);
                        if (enabled) setValue("readOnly", false, { shouldDirty: true });
                      }}
                    />
                    <span className="channel-readonly-switch" aria-hidden="true">
                      <span className="channel-readonly-switch-thumb" />
                    </span>
                    <span className="channel-readonly-toggle-copy">
                      <span>{t("appChannelToggle")}</span>
                      <span className="channel-readonly-toggle-state">{isApp ? t("on") : t("off")}</span>
                    </span>
                  </label>
                  <p className="channel-advanced-hint">{t("appChannelToggleHint")}</p>
                </div>
                {isApp && <label className="field">
                  <span className="field-label">{t("appChannelUrl")}</span>
                  <Input
                    data-testid="create-channel-app-url"
                    type="url"
                    maxLength={2048}
                    required
                    placeholder="https://example.com"
                    value={appUrl}
                    onChange={(event) => {
                      setError(null);
                      setValue("appUrl", event.target.value, { shouldDirty: true, shouldValidate: true });
                    }}
                  />
                </label>}
              </>}
            </div>
          </section>

          {error && <div className="error" role="alert">{error}</div>}
        </div>

        <ModalActions>
          <Button variant="secondary" data-testid="create-channel-cancel" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button type="submit" variant="primary" data-testid="create-channel-submit" disabled={isSubmitting}>
            {isSubmitting ? t("creating") : t("create")}
          </Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
