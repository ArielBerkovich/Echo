import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftIcon, EyeIcon, EyeOffIcon, IdCardIcon, InfoIcon, LockIcon, MailIcon, NotebookTextIcon, UserIcon } from "lucide-react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { api, getBackendUrl, rhssoLoginUrl } from "../api.js";
import BackendConnectionModal from "./BackendConnectionModal.js";
import CreationMigrationModal from "./CreationMigrationModal.js";
import Logo from "./Logo.js";
import { authSchema } from "../lib/formSchemas.js";
import { useI18n } from "../lib/i18n.js";

function usernameFromName(firstName, lastName) {
  return `${firstName} ${lastName}`
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 32)
    .replace(/\.+$/g, "") || "user";
}

function lettersOnly(value) {
  return String(value || "").replace(/[^A-Za-z]/g, "");
}

function usernameSuffixOnly(value) {
  return String(value || "").replace(/[^A-Za-z0-9]/g, "").toLowerCase();
}

function desktopConnectionIssue(error) {
  if (!error?.isNetworkError || !window.echoDesktopConfig?.changeBackendUrl) return null;
  return { backendUrl: error.backendUrl || getBackendUrl() };
}

// Little postal letters that drift gently around the hero panel — each with its
// own position, size, drift vector and timing for an organic "floating" feel.
const FLOATERS = [
  { t: "envelope", top: "10%", left: "12%", size: 34, dx: "14px", dy: "-18px", rot: "6deg", dur: 20, delay: 0 },
  { t: "note",     top: "18%", left: "63%", size: 24, dx: "-10px", dy: "14px", rot: "-8deg", dur: 23, delay: 2.2 },
  { t: "envelope", top: "70%", left: "20%", size: 30, dx: "10px", dy: "-18px", rot: "5deg", dur: 24, delay: 1.1 },
  { t: "envelope", top: "40%", left: "82%", size: 28, dx: "-14px", dy: "-10px", rot: "-6deg", dur: 21, delay: 4.2 },
  { t: "note",     top: "82%", left: "66%", size: 22, dx: "10px", dy: "12px", rot: "7deg", dur: 25, delay: 3.3 },
  { t: "envelope", top: "31%", left: "31%", size: 26, dx: "-8px", dy: "-18px", rot: "-5deg", dur: 22, delay: 6.1 },
  { t: "note",     top: "52%", left: "48%", size: 20, dx: "12px", dy: "8px", rot: "8deg", dur: 27, delay: 2.7 },
  { t: "envelope", top: "84%", left: "34%", size: 24, dx: "10px", dy: "-14px", rot: "4deg", dur: 23, delay: 1.6 },
];

// Combined login / register screen — split hero + auth form.
export default function Login({ onAuthed, initialError = "" }) {
  const { t, translateError } = useI18n();
  const [mode, setMode] = useState(() => {
    return "login";
  });
  const [creationMigration, setCreationMigration] = useState(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    return hash.get("rhsso_creation") === "pending" ? "rhsso" : null;
  });
  const [showPw, setShowPw] = useState(false);
  const [serverError, setServerError] = useState(initialError || null);
  const [needsSetup, setNeedsSetup] = useState(false); // no users yet → create the admin
  const [registerStep, setRegisterStep] = useState(1);
  const [usernameSuggestions, setUsernameSuggestions] = useState([]);
  const [usernameTaken, setUsernameTaken] = useState(false);
  const [usernameSuffix, setUsernameSuffix] = useState("");
  const [rhssoEnabled, setRhssoEnabled] = useState(false);
  const [passwordHelpBusy, setPasswordHelpBusy] = useState(false);
  const [passwordHelpMessage, setPasswordHelpMessage] = useState("");
  const [passwordHelpError, setPasswordHelpError] = useState("");
  const [connectionIssue, setConnectionIssue] = useState(null);
  const [setupStatusAttempt, setSetupStatusAttempt] = useState(0);
  const [showLocalAuth, setShowLocalAuth] = useState(false);

  const isRegister = needsSetup || mode === "register";
  const ssoLanding = rhssoEnabled && !needsSetup && !isRegister && !showLocalAuth;
  const resolver = useMemo(
    () => zodResolver(authSchema(needsSetup ? "admin" : isRegister ? "register" : "login")),
    [isRegister, needsSetup]
  );
  const {
    register,
    handleSubmit,
    clearErrors,
    setValue,
    trigger,
    watch,
    formState: { errors, isSubmitting },
  } = useForm({
    mode: "onChange",
    resolver,
    defaultValues: {
      username: "",
      firstName: "",
      lastName: "",
      password: "",
      confirmPassword: "",
      birthdayDate: "",
      organizationStartDate: "",
    },
  });
  const firstName = watch("firstName");
  const lastName = watch("lastName");
  const username = watch("username");
  const usernameBase = usernameFromName(firstName || "", lastName || "");
  const usernameField = register("username");
  const firstNameField = register("firstName");
  const lastNameField = register("lastName");
  const usernameEdited = useRef(false);

  useEffect(() => {
    if (!isRegister || usernameEdited.current) return;
    setValue("username", usernameFromName(firstName || "", lastName || ""), { shouldValidate: true });
    setUsernameSuffix("");
    setUsernameTaken(false);
    setUsernameSuggestions([]);
  }, [firstName, lastName, isRegister, setValue, usernameEdited]);

  // Check the generated/custom handle while the user is filling out step two.
  useEffect(() => {
    if (!isRegister || needsSetup || registerStep !== 2 || !firstName || !lastName || !username) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .usernameOptions(firstName, lastName, username)
        .then(({ available, suggestions }) => {
          if (cancelled) return;
          if (username === usernameBase) setUsernameTaken(!available);
          setUsernameSuggestions(available ? [] : suggestions || []);
        })
        .catch((error) => {
          if (cancelled) return;
          const issue = desktopConnectionIssue(error);
          if (issue) setConnectionIssue(issue);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [firstName, lastName, username, usernameBase, isRegister, needsSetup, registerStep]);

  // First-run: if the workspace has no accounts, show the "create admin" screen.
  useEffect(() => {
    let cancelled = false;
    api
      .setupStatus()
      .then(({ needsSetup, rhssoEnabled }) => {
        if (cancelled) return;
        setRhssoEnabled(!!rhssoEnabled);
        if (needsSetup) {
          setNeedsSetup(true);
          setMode("register");
          setRegisterStep(2);
          setValue("username", "admin", { shouldValidate: true });
          setUsernameSuffix("");
          usernameEdited.current = true;
        }
      })
      .catch((error) => {
        if (cancelled) return;
        const issue = desktopConnectionIssue(error);
        if (issue) setConnectionIssue(issue);
      });
    return () => {
      cancelled = true;
    };
  }, [setValue, setupStatusAttempt]);

  function switchMode(next) {
    setServerError(null);
    setUsernameSuggestions([]);
    setUsernameTaken(false);
    setUsernameSuffix("");
    setPasswordHelpMessage("");
    setPasswordHelpError("");
    clearErrors();
    setMode(next);
    setRegisterStep(1);
    if (next === "register") {
      usernameEdited.current = false;
      setValue("password", "", { shouldValidate: false });
      setShowPw(false);
    }
  }

  function showLocalLogin() {
    setServerError(null);
    setShowLocalAuth(true);
  }

  function backToSso() {
    switchMode("login");
    setShowLocalAuth(false);
  }

  async function requestPasswordHelp() {
    const requestedUsername = String(username || "").trim();
    setPasswordHelpMessage("");
    setPasswordHelpError("");
    if (!requestedUsername) {
      setPasswordHelpError(t("loginEnterUsernameForHelp"));
      return;
    }

    setPasswordHelpBusy(true);
    try {
      const result = await api.requestPasswordHelp(requestedUsername);
      setPasswordHelpMessage(result.message);
    } catch (error) {
      const issue = desktopConnectionIssue(error);
      if (issue) {
        setConnectionIssue(issue);
        return;
      }
      setPasswordHelpError(translateError(error.message));
    } finally {
      setPasswordHelpBusy(false);
    }
  }

  const submit = handleSubmit(
    async (values) => {
      setServerError(null);
      try {
        const payload = isRegister
          ? {
              username: values.username,
              password: values.password,
              birthdayDate: values.birthdayDate,
              organizationStartDate: values.organizationStartDate,
              ...(needsSetup ? {} : { firstName: values.firstName, lastName: values.lastName }),
            }
          : { username: values.username, password: values.password };
        const result = isRegister ? await api.register(payload) : await api.login(payload);
        onAuthed(result);
      } catch (err) {
        const issue = desktopConnectionIssue(err);
        if (issue) {
          setConnectionIssue(issue);
          return;
        }
        setServerError(translateError(err.message));
        if (err.usernameTaken && err.suggestions) {
          setUsernameTaken(true);
          setUsernameSuggestions(err.suggestions);
        }
      }
    },
    (validationErrors) => {
      if (validationErrors.confirmPassword) {
        setServerError(translateError(validationErrors.confirmPassword.message) || t("loginConfirmPasswordRequired"));
      } else if (validationErrors.password) {
        setServerError(translateError(validationErrors.password.message) || t("loginValidPasswordRequired"));
      } else {
        const firstError = Object.values(validationErrors)[0];
        setServerError(translateError(firstError?.message) || t("loginCompleteRequiredFields"));
      }
    }
  );

  async function continueRegistration() {
    const valid = await trigger(["firstName", "lastName"]);
    if (valid) {
      setServerError(null);
      setRegisterStep(2);
    } else {
      setServerError(t("loginEnterNamesToContinue"));
    }
  }

  return (
    <div className="auth-screen">
      <div className="auth-bg" aria-hidden="true">
        <div className="blob b1" />
        <div className="blob b2" />
        <div className="blob b3" />
        <div className="auth-grid" />
      </div>

      <div className="auth-shell">
        {/* Brand / hero panel */}
        <aside className="auth-hero" aria-hidden="true">
          <div className="auth-letters">
            {FLOATERS.map((f, i) => (
              <span
                key={i}
                className="floatk"
                style={{
                  top: f.top,
                  left: f.left,
                  width: f.size,
                  height: f.size,
                  "--dx": f.dx,
                  "--dy": f.dy,
                  "--rot": f.rot,
                  animationDuration: `${f.dur}s`,
                  animationDelay: `${f.delay}s`,
                }}
              >
                {f.t === "note" ? <NotebookTextIcon /> : <MailIcon />}
              </span>
            ))}
          </div>
          <div className="auth-hero-mid">
            <div className="auth-logo-wrap">
              <div className="auth-hero-glow" />
              <div className="auth-ripples">
                <span className="auth-ripple" />
                <span className="auth-ripple" />
                <span className="auth-ripple" />
              </div>
              <Logo size={132} />
            </div>
          </div>
        </aside>

        {/* Auth form panel */}
        <form
          className={`auth-card ${needsSetup ? "setup" : ""}`}
          data-testid="auth-card"
          onSubmit={(event) => {
            if (isRegister && !needsSetup && registerStep === 1) {
              event.preventDefault();
              continueRegistration();
              return;
            }
            submit(event);
          }}
        >
          <div className="auth-card-content">
          <div className="auth-card-head">
            <div className="auth-card-brand">
              <div className="auth-logo-sm">
                <Logo size={56} />
              </div>
              <h1 className="auth-card-name">Echo</h1>
            </div>
          </div>

          {rhssoEnabled && showLocalAuth && !isRegister && (
            <div className="auth-local-heading">
              <button
                type="button"
                className="auth-back"
                onClick={backToSso}
                title={t("loginBackToOptions")}
                aria-label={t("loginBackToOptions")}
              >
                <ArrowLeftIcon size={14} strokeWidth={2} />
              </button>
            </div>
          )}

          {!needsSetup && (!rhssoEnabled || showLocalAuth) && (
            <div className="auth-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={!isRegister}
                className={!isRegister ? "active" : ""}
                onClick={() => switchMode("login")}
              >
                {t("signIn")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isRegister}
                className={isRegister ? "active" : ""}
                onClick={() => switchMode("register")}
              >
                {t("loginCreateAccount")}
              </button>
              <span className={`auth-tab-ind ${isRegister ? "right" : ""}`} />
            </div>
          )}

          {needsSetup && <div className="setup-badge">🛡 {t("loginFirstTimeSetup")}</div>}

          {ssoLanding ? (
            <div className="auth-sso-landing">
              <button
                type="button"
                className="auth-sso auth-sso-primary"
                onClick={() => {
                  if (window.echoDesktopAuth) {
                    void window.echoDesktopAuth.startRhssoLogin();
                  } else {
                    window.location.assign(rhssoLoginUrl());
                  }
                }}
              >
                {t("loginSignInWithRhsso")}
              </button>
              <div className="auth-divider"><span>{t("or")}</span></div>
              <button type="button" className="auth-local-link" onClick={showLocalLogin}>
                {t("loginSignInLocal")}
              </button>
              {serverError && <span className="field-hint error" data-testid="auth-error">{serverError}</span>}
            </div>
          ) : null}

          {isRegister && !needsSetup && registerStep === 2 && (
            <div className="auth-subtitle-row">
              <button
                type="button"
                className="auth-back"
                onClick={() => setRegisterStep(1)}
                title={t("loginBackToNames")}
                aria-label={t("loginBackToNames")}
              >
                <ArrowLeftIcon size={14} strokeWidth={2} />
              </button>
            </div>
          )}

          {needsSetup && (
            <div className="setup-callout">
              {t("loginFirstSetupHint")}
            </div>
          )}

          {!ssoLanding && <>
          {isRegister && !needsSetup && registerStep === 1 && (
            <>
              <label className="field">
                <span>{t("loginFirstName")}</span>
                <div className="input-wrap">
                  <IdCardIcon size={17} strokeWidth={1.6} />
                  <input
                    {...firstNameField}
                    autoComplete="given-name"
                    placeholder={t("loginFirstName")}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        continueRegistration();
                      }
                    }}
                    onBeforeInput={(event) => {
                      if (event.data && /[^A-Za-z]/.test(event.data)) event.preventDefault();
                    }}
                    onChange={(event) => firstNameField.onChange({
                      target: { name: firstNameField.name, value: lettersOnly(event.target.value) },
                    })}
                  />
                </div>
                {errors.firstName && <span className="field-hint error small">{translateError(errors.firstName.message)}</span>}
              </label>
              <label className="field">
                <span>{t("loginLastName")}</span>
                <div className="input-wrap">
                  <IdCardIcon size={17} strokeWidth={1.6} />
                  <input
                    {...lastNameField}
                    autoComplete="family-name"
                    placeholder={t("loginLastName")}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        continueRegistration();
                      }
                    }}
                    onBeforeInput={(event) => {
                      if (event.data && /[^A-Za-z]/.test(event.data)) event.preventDefault();
                    }}
                    onChange={(event) => lastNameField.onChange({
                      target: { name: lastNameField.name, value: lettersOnly(event.target.value) },
                    })}
                  />
                </div>
                {errors.lastName && <span className="field-hint error small">{translateError(errors.lastName.message)}</span>}
              </label>
            </>
          )}

          {isRegister && !needsSetup && registerStep === 1 ? (
            <button type="button" className="btn-primary auth-submit" onClick={continueRegistration}>
              {t("continue")}
            </button>
          ) : <>
          <label className="field">
            <span>{needsSetup ? t("loginAdminUsername") : t("loginUsername")}</span>
            {isRegister && !needsSetup ? (
              <div className="input-wrap username-composed">
                <UserIcon size={17} strokeWidth={1.6} />
                <span className="auth-username-prefix">{usernameBase}</span>
                <input
                  {...usernameField}
                  type="text"
                  className="auth-username-credential"
                  autoComplete="username"
                  aria-hidden="true"
                  value={`${usernameBase}${usernameSuffix}`}
                  readOnly
                />
                {usernameTaken && (
                  <input
                    name="username-suffix"
                    value={usernameSuffix}
                    onBeforeInput={(event) => {
                      if (event.data && /[^A-Za-z0-9]/.test(event.data)) event.preventDefault();
                    }}
                    onChange={(event) => {
                      usernameEdited.current = true;
                      const suffix = usernameSuffixOnly(event.target.value);
                    setUsernameSuffix(suffix);
                    setServerError(null);
                    setUsernameSuggestions([]);
                    setValue("username", `${usernameBase}${suffix}`, { shouldValidate: true });
                  }}
                    autoComplete="off"
                    placeholder={t("loginUsernameSuffix")}
                  />
                )}
              </div>
            ) : (
              <div className="input-wrap">
                <UserIcon size={17} strokeWidth={1.6} />
                <input
                  {...usernameField}
                  autoComplete="username"
                  placeholder={needsSetup ? "admin" : t("loginUsername")}
                  readOnly={needsSetup}
                />
              </div>
            )}
            {errors.username && <span className="field-hint error small">{translateError(errors.username.message)}</span>}
          </label>
          {needsSetup ? (
            <span className="field-hint">{t("loginAdminUsernameHint")}</span>
          ) : null}

          {isRegister && !needsSetup && <>
            <label className="field">
              <span>{t("birthdayDate")}</span>
              <input className="auth-date-input" {...register("birthdayDate")} type="date" max={new Date().toISOString().slice(0, 10)} autoComplete="bday" />
              {errors.birthdayDate && <span className="field-hint error small">{translateError(errors.birthdayDate.message)}</span>}
            </label>
            <label className="field">
              <span>{t("organizationStartDate")}</span>
              <input className="auth-date-input" {...register("organizationStartDate")} type="date" max={new Date().toISOString().slice(0, 10)} />
              {errors.organizationStartDate && <span className="field-hint error small">{translateError(errors.organizationStartDate.message)}</span>}
            </label>
          </>}

          {isRegister && !needsSetup && usernameSuggestions.length > 0 && (
            <div className="auth-username-options">
              <span className="field-hint">{t("loginUsernameTakenHint")}</span>
              <div className="auth-username-suggestions">
                {usernameSuggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    className="link"
                    onClick={() => {
                      setValue("username", suggestion, { shouldValidate: true });
                      setUsernameSuffix(suggestion.slice(usernameBase.length));
                      setServerError(null);
                      setUsernameSuggestions([]);
                      usernameEdited.current = true;
                    }}
                  >
                    @{suggestion}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="field">
            <div className={`field-heading field-label-row${!isRegister ? " login-password-label" : ""}`}>
              <label htmlFor="auth-password">{t("password")}</label>
              {isRegister && (
                <button
                  type="button"
                  className="password-info"
                  title={t("passwordRule")}
                  aria-label={t("passwordRule")}
                >
                  <InfoIcon size={14} strokeWidth={2} />
                </button>
              )}
              {!isRegister && (
                <button
                  type="button"
                  className="auth-forgot"
                  aria-label={t("loginForgotPassword")}
                  disabled={passwordHelpBusy}
                  onClick={requestPasswordHelp}
                >
                  {passwordHelpBusy ? t("loginRequesting") : t("loginForgotPassword")}
                </button>
              )}
            </div>
            <div className="input-wrap">
              <LockIcon size={17} strokeWidth={1.6} />
                <input
                  {...register("password")}
                  id="auth-password"
                  data-testid="auth-password"
                type={showPw ? "text" : "password"}
                autoComplete={isRegister ? "new-password" : "current-password"}
                placeholder={isRegister ? t("loginCreatePassword") : t("loginEnterPassword")}
                onKeyDown={needsSetup ? (event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    submit();
                  }
                } : undefined}
              />
              <button
                type="button"
                className="pw-toggle"
                onClick={() => setShowPw((v) => !v)}
                aria-label={showPw ? t("loginHidePassword") : t("loginShowPassword")}
                tabIndex={-1}
              >
                {showPw ? <EyeOffIcon size={17} strokeWidth={1.6} /> : <EyeIcon size={17} strokeWidth={1.6} />}
              </button>
            </div>
            {errors.password && <span className="field-hint error small">{translateError(errors.password.message)}</span>}
            {!isRegister && serverError && <span className="field-hint error small" data-testid="auth-error">{serverError}</span>}
            {!isRegister && passwordHelpError && (
              <span className="field-hint error small">{passwordHelpError}</span>
            )}
            {!isRegister && passwordHelpMessage && (
              <span className="field-hint auth-help-success" role="status">{passwordHelpMessage}</span>
            )}
          </div>

          {isRegister && (
            <label className="field confirm-password-field">
              <span>{t("loginConfirmPassword")}</span>
              <div className="input-wrap">
                <LockIcon size={17} strokeWidth={1.6} />
                <input
                  {...register("confirmPassword")}
                  type="password"
                  autoComplete="new-password"
                  placeholder={t("loginReenterPassword")}
                />
              </div>
              {errors.confirmPassword && <span className="field-hint error small">{translateError(errors.confirmPassword.message)}</span>}
            </label>
          )}

          <button type="submit" className="btn-primary auth-submit" disabled={isSubmitting}>
            {isSubmitting ? (
              <span className="spinner" />
            ) : needsSetup ? (
              t("loginCreateAdminAccount")
            ) : isRegister ? (
              t("loginCreateAccount")
            ) : (
              t("signIn")
            )}
          </button>

          </>}
          </>}
          {!needsSetup && !isRegister && !ssoLanding && (
            <p className="auth-switch">
              {t("loginNewToEcho")} {" "}
              <button
                type="button"
                className="link"
                onClick={() => switchMode("register")}
              >
                {t("loginCreateAccount")}
              </button>
            </p>
          )}
          {!needsSetup && isRegister && registerStep === 2 && (
            <p className="auth-switch">
              {t("loginOldAccountQuestion")} {" "}
              <button
                type="button"
                className="link"
                onClick={async () => {
                  const valid = await trigger([
                    "firstName",
                    "lastName",
                    "username",
                    "password",
                    "confirmPassword",
                  ]);
                  if (valid) setCreationMigration("local");
                }}
              >
                {t("loginBringHistory")}
              </button>
            </p>
          )}
          </div>
        </form>
      </div>

      {creationMigration ? (
        <CreationMigrationModal
          kind={creationMigration}
          newAccount={{
            username,
            password: watch("password"),
          }}
          onAuthed={onAuthed}
          onClose={creationMigration === "local" ? () => setCreationMigration(null) : undefined}
        />
      ) : null}

      {connectionIssue ? (
        <BackendConnectionModal
          backendUrl={connectionIssue.backendUrl}
          onClose={() => setConnectionIssue(null)}
          onRetry={() => {
            setConnectionIssue(null);
            setSetupStatusAttempt((attempt) => attempt + 1);
          }}
        />
      ) : null}
    </div>
  );
}
