const { app, BrowserWindow, WebContentsView, session, dialog, ipcMain, Menu, Notification, safeStorage, shell } = require("electron");
const { autoUpdater } = require("electron-updater");
const { nextZoomLevel, readStoredZoomLevel, writeStoredZoomLevel, zoomActionForInput } = require("./zoom.cjs");
const fs = require("node:fs");
const path = require("node:path");

const NOTIFICATION_LIFETIME_MS = 5000;
const UPDATE_CHECK_DELAY_MS = 10_000;
const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
const notificationState = new Map();
let mainWindow;
let appChannelView;

function closeAppChannelView() {
  if (!appChannelView) return;
  const { view, window } = appChannelView;
  appChannelView = undefined;
  if (!window.isDestroyed()) window.contentView.removeChildView(view);
  if (!view.webContents.isDestroyed()) view.webContents.close();
}

function validAppChannelUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isAppChannelSender(event) {
  const contents = mainWindow?.webContents;
  if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame) return false;
  const expectedUrl = process.env.ELECTRON_START_URL;
  const actualUrl = event.senderFrame.url;
  if (expectedUrl) return isAppUrl(actualUrl, expectedUrl);
  try {
    const actual = new URL(actualUrl);
    actual.hash = "";
    actual.search = "";
    return actual.href === require("node:url").pathToFileURL(path.join(clientDistPath(), "index.html")).href;
  } catch {
    return false;
  }
}

ipcMain.handle("echo:app-channel-open", (event, { key, url, userId } = {}) => {
  if (!isAppChannelSender(event) || !validAppChannelUrl(url) ||
      typeof key !== "string" || !/^[a-f0-9]{24}$/i.test(userId)) {
    throw new Error("Invalid app channel request");
  }
  closeAppChannelView();
  const partitionId = require("node:crypto").createHash("sha256")
    .update(JSON.stringify([backendUrl(), userId])).digest("hex");
  const appSession = session.fromPartition("persist:echo-apps-" + partitionId);
  appSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  appSession.setPermissionCheckHandler(() => false);
  const view = new WebContentsView({
    webPreferences: {
      session: appSession,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  appChannelView = { key, view, window: mainWindow };
  mainWindow.contentView.addChildView(view);
  view.setVisible(false);
  const contents = view.webContents;
  const reportState = () => {
    if (appChannelView?.view !== view || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("echo:app-channel-state", key, {
      url: contents.getURL() || url,
      canGoBack: contents.navigationHistory.canGoBack(),
      loading: contents.isLoading(),
    });
  };
  const reportError = (message) => {
    if (appChannelView?.view !== view || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("echo:app-channel-error", key, message);
    view.setVisible(false);
  };
  for (const eventName of ["did-navigate", "did-navigate-in-page", "did-start-loading", "did-stop-loading"]) {
    contents.on(eventName, reportState);
  }
  contents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) reportError(description);
  });
  contents.on("render-process-gone", () => reportError("The app closed unexpectedly"));
  contents.setWindowOpenHandler(({ url: targetUrl, disposition }) => {
    if (validAppChannelUrl(targetUrl) && ["foreground-tab", "background-tab"].includes(disposition)) {
      contents.loadURL(targetUrl).catch(error => {
        if (error.code !== "ERR_ABORTED") reportError(error.message);
      });
    }
    return { action: "deny" };
  });
  for (const eventName of ["will-navigate", "will-redirect"]) {
    contents.on(eventName, (navigationEvent, targetUrl) => {
      if (navigationEvent.isMainFrame === false) return;
      if (!validAppChannelUrl(navigationEvent.url || targetUrl)) navigationEvent.preventDefault();
    });
  }
  contents.loadURL(url).catch((error) => {
    if (error.code !== "ERR_ABORTED") reportError(error.message);
  });
});

ipcMain.on("echo:app-channel-bounds", (event, key, bounds) => {
  if (!isAppChannelSender(event) || appChannelView?.key !== key) return;
  const { view } = appChannelView;
  if (!bounds || !["x", "y", "width", "height"].every((field) => Number.isFinite(bounds[field]))) {
    view.setVisible(false);
    return;
  }
  const [width, height] = mainWindow.getContentSize();
  const x = Math.max(0, Math.round(bounds.x));
  const y = Math.max(0, Math.round(bounds.y));
  const w = Math.min(width - x, Math.round(bounds.width));
  const h = Math.min(height - y, Math.round(bounds.height));
  if (w <= 0 || h <= 0) {
    view.setVisible(false);
    return;
  }
  view.setBounds({ x, y, width: w, height: h });
  view.setVisible(true);
});

ipcMain.on("echo:app-channel-close", (event, key) => {
  if (isAppChannelSender(event) && appChannelView?.key === key) closeAppChannelView();
});

ipcMain.on("echo:app-channel-command", (event, key, command) => {
  if (!isAppChannelSender(event) || appChannelView?.key !== key) return;
  const contents = appChannelView.view.webContents;
  if (contents.isDestroyed()) return;
  if (command === "back" && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
  if (command === "reload") contents.reload();
});

let setupWindow;
let rhssoWindow;
let updateFeedUrl;
let updateCheckTimer;
let updateCheckInFlight = false;
let updateDownloaded = false;
let launchedAfterUpdate = process.argv.includes("--updated");

function appIconPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "echo-logo.png")
    : path.join(__dirname, "../client/src/assets/echo-logo.png");
}

function configPath() {
  return path.join(app.getPath("userData"), "config.json");
}

function pendingUpdatePath() {
  return path.join(app.getPath("userData"), "pending-update.json");
}

function zoomLevelPath() {
  return path.join(app.getPath("userData"), "zoom-level.json");
}

function readZoomLevel() {
  return readStoredZoomLevel(zoomLevelPath());
}

function saveZoomLevel(level) {
  try {
    writeStoredZoomLevel(zoomLevelPath(), level);
  } catch (error) {
    console.warn("Could not save the Echo zoom level:", error?.message || error);
  }
}

function configureWindowZoom(window) {
  window.webContents.setZoomLevel(readZoomLevel());
  window.webContents.on("before-input-event", (event, input) => {
    const action = zoomActionForInput(input);
    if (!action) return;
    event.preventDefault();
    const next = nextZoomLevel(window.webContents.getZoomLevel(), action);
    window.webContents.setZoomLevel(next);
    saveZoomLevel(next);
  });
}

function authTokenPath() {
  return path.join(app.getPath("userData"), "auth-token.json");
}

function readStoredAuthToken() {
  try {
    const stored = JSON.parse(fs.readFileSync(authTokenPath(), "utf8"));
    if (!stored?.encrypted || !safeStorage.isEncryptionAvailable()) return null;
    return safeStorage.decryptString(Buffer.from(stored.encrypted, "base64"));
  } catch (error) {
    if (error?.code !== "ENOENT") console.warn("Could not read the saved Echo session:", error?.message || error);
    return null;
  }
}

function saveAuthToken(token) {
  if (!token || !safeStorage.isEncryptionAvailable()) return;
  try {
    fs.mkdirSync(path.dirname(authTokenPath()), { recursive: true });
    const encrypted = safeStorage.encryptString(String(token)).toString("base64");
    fs.writeFileSync(authTokenPath(), JSON.stringify({ encrypted }));
  } catch (error) {
    console.warn("Could not save the Echo session:", error?.message || error);
  }
}

function clearAuthToken() {
  try {
    fs.rmSync(authTokenPath(), { force: true });
  } catch (error) {
    console.warn("Could not clear the saved Echo session:", error?.message || error);
  }
}

function markPendingUpdate(version) {
  try {
    fs.mkdirSync(path.dirname(pendingUpdatePath()), { recursive: true });
    fs.writeFileSync(pendingUpdatePath(), JSON.stringify({ version }));
  } catch (error) {
    console.warn("Could not save the pending Echo update:", error?.message || error);
  }
}

function consumePendingUpdate() {
  try {
    const marker = JSON.parse(fs.readFileSync(pendingUpdatePath(), "utf8"));
    fs.unlinkSync(pendingUpdatePath());
    return marker.version === app.getVersion();
  } catch (error) {
    if (error?.code !== "ENOENT") {
      console.warn("Could not read the pending Echo update:", error?.message || error);
    }
    return false;
  }
}

function configuredUrl() {
  try {
    const config = JSON.parse(fs.readFileSync(configPath(), "utf8"));
    return typeof config.backendUrl === "string" ? config.backendUrl : null;
  } catch {
    return null;
  }
}

function backendUrl() {
  const explicit = process.env.ECHO_BACKEND_URL || process.argv.find((arg) => arg.startsWith("--echo-server-url="));
  return explicit?.startsWith("--echo-server-url=")
    ? explicit.slice("--echo-server-url=".length)
    : explicit || configuredUrl();
}

function openExternalUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if (!["http:", "https:", "mailto:", "tel:"].includes(url.protocol)) return false;
  void shell.openExternal(url.toString()).catch((error) => {
    console.warn("Could not open external link:", error?.message || error);
  });
  return true;
}

function isAppUrl(value, uiUrl) {
  if (!uiUrl) return value.startsWith("file:");
  try {
    return new URL(value).origin === new URL(uiUrl).origin;
  } catch {
    return false;
  }
}

function clientDistPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "client-dist")
    : path.join(__dirname, "../client/dist");
}

function rhssoCallbackFragment(value) {
  try {
    const url = new URL(value);
    const params = new URLSearchParams(url.hash.slice(1));
    if (!["rhsso_token", "rhsso_error", "rhsso_creation", "migration", "migration_error"]
      .some((key) => params.has(key))) return null;
    return url.hash.slice(1);
  } catch {
    return null;
  }
}

function showRhssoResult(fragment) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  void mainWindow.webContents.executeJavaScript(
    `window.location.hash = ${JSON.stringify(`#${fragment}`)}; window.location.reload();`
  );
}

function closeRhssoWindow() {
  if (rhssoWindow && !rhssoWindow.isDestroyed()) rhssoWindow.close();
  rhssoWindow = undefined;
}

function startRhssoLogin() {
  const baseUrl = backendUrl();
  if (!baseUrl) return { ok: false, error: "Echo is not configured" };

  closeRhssoWindow();
  rhssoWindow = new BrowserWindow({
    title: "Echo sign-in",
    width: 520,
    height: 760,
    parent: mainWindow,
    modal: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  rhssoWindow.webContents.on("will-redirect", (event, targetUrl) => {
    const fragment = rhssoCallbackFragment(targetUrl);
    if (!fragment) return;
    event.preventDefault();
    showRhssoResult(fragment);
    closeRhssoWindow();
  });
  rhssoWindow.webContents.on("will-navigate", (event, targetUrl) => {
    const fragment = rhssoCallbackFragment(targetUrl);
    if (!fragment) return;
    event.preventDefault();
    showRhssoResult(fragment);
    closeRhssoWindow();
  });
  rhssoWindow.on("closed", () => {
    rhssoWindow = undefined;
  });
  rhssoWindow.loadURL(`${baseUrl.replace(/\/+$/, "")}/api/auth/rhsso/login`);
  return { ok: true };
}

function desktopUpdatePlatform() {
  if (process.platform === "win32") return "windows";
  if (process.platform === "linux" && process.env.APPIMAGE) return "linux";
  return null;
}

async function checkForDesktopUpdate() {
  if (updateCheckInFlight || updateDownloaded) return;
  updateCheckInFlight = true;
  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    console.warn("Desktop update check failed:", error?.message || error);
  } finally {
    updateCheckInFlight = false;
  }
}

function configureDesktopUpdates(url) {
  const platform = desktopUpdatePlatform();
  if (!app.isPackaged || !platform || process.env.ECHO_DISABLE_AUTO_UPDATE === "1") return;

  let feedUrl;
  try {
    feedUrl = `${new URL(url).toString().replace(/\/+$/, "")}/api/desktop-updates/${platform}`;
  } catch {
    console.warn("Desktop updates are disabled because the configured Echo URL is invalid");
    return;
  }
  if (feedUrl === updateFeedUrl) return;

  updateFeedUrl = feedUrl;
  autoUpdater.setFeedURL({ provider: "generic", url: feedUrl });
  clearTimeout(updateCheckTimer);
  updateCheckTimer = setTimeout(() => {
    void checkForDesktopUpdate();
    updateCheckTimer = setInterval(() => void checkForDesktopUpdate(), UPDATE_CHECK_INTERVAL_MS);
    updateCheckTimer.unref?.();
  }, UPDATE_CHECK_DELAY_MS);
  updateCheckTimer.unref?.();
}

function initializeDesktopUpdates() {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on("error", (error) => {
    console.warn("Desktop updater error:", error?.message || error);
  });
  autoUpdater.on("update-downloaded", async (info) => {
    updateDownloaded = true;
    const options = {
      type: "info",
      title: "Echo update ready",
      message: `Echo ${info.version} has been downloaded.`,
      detail: "Restart Echo now to finish installing the update.",
      buttons: ["Restart and update"],
      defaultId: 0,
      noLink: true,
    };
    if (mainWindow && !mainWindow.isDestroyed()) {
      await dialog.showMessageBox(mainWindow, options);
    } else {
      await dialog.showMessageBox(options);
    }
    markPendingUpdate(info.version);
    // The confirmation dialog above is the user-facing consent. Run the
    // downloaded NSIS installer silently so the update does not open the
    // Windows installation wizard during the restart.
    autoUpdater.quitAndInstall(true, true);
  });
}

function createWindow(url, uiUrl = null) {
  mainWindow = new BrowserWindow({
    title: "Echo",
    icon: appIconPath(),
    width: 1440,
    height: 960,
    minWidth: 960,
    minHeight: 640,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "preload.cjs"),
      additionalArguments: [
        `--echo-backend-url=${url}`,
        `--echo-app-version=${app.getVersion()}`,
        `--echo-was-updated=${launchedAfterUpdate}`,
      ],
    },
  });
  configureWindowZoom(mainWindow);

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    openExternalUrl(targetUrl);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, targetUrl) => {
    if (isAppUrl(targetUrl, uiUrl)) return;
    if (openExternalUrl(targetUrl)) event.preventDefault();
  });

  if (uiUrl) mainWindow.loadURL(uiUrl);
  else {
    mainWindow.loadFile(path.join(clientDistPath(), "index.html"));
  }
  mainWindow.on("close", closeAppChannelView);
  mainWindow.webContents.on("render-process-gone", closeAppChannelView);
  mainWindow.webContents.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) closeAppChannelView();
  });
  mainWindow.on("closed", () => {
    mainWindow = undefined;
  });
  const notifyFullscreenState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("echo:fullscreen-changed", mainWindow.isFullScreen());
  };
  mainWindow.on("enter-full-screen", notifyFullscreenState);
  mainWindow.on("leave-full-screen", notifyFullscreenState);
  configureDesktopUpdates(url);
}

function showSetupWindow() {
  setupWindow = new BrowserWindow({
    title: "Echo",
    icon: appIconPath(),
    width: 520,
    height: 360,
    resizable: false,
    minimizable: false,
    maximizable: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  setupWindow.loadFile(path.join(__dirname, "setup.html"));
  setupWindow.on("closed", () => {
    setupWindow = undefined;
    if (!mainWindow) app.quit();
  });
}

function persistBackendUrl(value) {
  const candidate = String(value || "").trim().replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: "Enter a valid backend URL, such as https://echo.example.com" };
  }
  if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) {
    return { ok: false, error: "The backend URL must use HTTP or HTTPS and cannot contain credentials" };
  }

  try {
    fs.mkdirSync(path.dirname(configPath()), { recursive: true });
    fs.writeFileSync(configPath(), JSON.stringify({ backendUrl: candidate }, null, 2));
  } catch {
    return { ok: false, error: "Echo could not save the backend URL" };
  }
  return { ok: true, backendUrl: candidate };
}

ipcMain.handle("echo:save-backend-url", (_event, value) => {
  const result = persistBackendUrl(value);
  if (!result.ok) return result;
  createWindow(result.backendUrl);
  if (setupWindow && !setupWindow.isDestroyed()) setupWindow.close();
  return { ok: true };
});

ipcMain.handle("echo:change-backend-url", (_event, value) => {
  const result = persistBackendUrl(value);
  if (!result.ok) return result;
  setTimeout(() => {
    app.relaunch();
    app.exit(0);
  }, 150);
  return { ok: true };
});

ipcMain.handle("echo:load-auth-token", () => readStoredAuthToken());
ipcMain.handle("echo:save-auth-token", (_event, token) => {
  saveAuthToken(token);
  return { ok: true };
});
ipcMain.handle("echo:clear-auth-token", () => {
  clearAuthToken();
  return { ok: true };
});
ipcMain.handle("echo:start-rhsso-login", () => startRhssoLogin());

const migrationMethods = new Map([
  ["start", "POST"],
  ["status", "GET"],
  ["attach-source", "POST"],
  ["create-rhsso-user", "POST"],
  ["confirm", "POST"],
]);

ipcMain.handle("echo:account-migration", async (event, action, payload) => {
  const contents = mainWindow?.webContents;
  const method = migrationMethods.get(action);
  const baseUrl = backendUrl();
  if (!contents || event.senderFrame !== contents.mainFrame || !method || !baseUrl) {
    throw new Error("Invalid account migration request");
  }
  // Native session requests can use the HttpOnly cookie set by the login
  // window. The file renderer's cross-site requests cannot send it.
  const response = await contents.session.fetch(`${baseUrl.replace(/\/+$/, "")}/api/auth/migration/${action}`, {
    method,
    credentials: "include",
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
    ...(method === "POST" ? {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload ?? {}),
    } : {}),
  });
  return { status: response.status, body: await response.text() };
});
ipcMain.handle("echo:get-fullscreen", () => ({
  ok: true,
  fullScreen: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()),
}));
ipcMain.handle("echo:toggle-fullscreen", () => {
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, fullScreen: false };
  const fullScreen = !mainWindow.isFullScreen();
  mainWindow.setFullScreen(fullScreen);
  return { ok: true, fullScreen };
});

ipcMain.handle("echo:open-windows-path", async (event, value) => {
  const contents = mainWindow?.webContents;
  const frame = event.senderFrame;
  const appUrl = new URL(frame?.url || "about:blank");
  appUrl.hash = "";
  appUrl.search = "";
  const expectedUrl = process.env.ELECTRON_START_URL;
  const trusted = expectedUrl && !app.isPackaged
    ? isAppUrl(appUrl.href, expectedUrl)
    : appUrl.href === require("node:url").pathToFileURL(path.join(clientDistPath(), "index.html")).href;
  if (process.platform !== "win32" || !contents || frame !== contents.mainFrame || !trusted) {
    return { ok: false, error: "Unsupported platform or window" };
  }
  const windowsPath = /^(?:[a-z]:\\(?:[^\\/:<>"|?*\x00-\x1f]+\\)*[^\\/:<>"|?*\x00-\x1f]*|\\\\[^\\/:<>"|?*\x00-\x1f]+\\[^\\/:<>"|?*\x00-\x1f]+(?:\\[^\\/:<>"|?*\x00-\x1f]+)*(?:\\)?)$/i;
  if (typeof value !== "string" || !windowsPath.test(value)) {
    return { ok: false, error: "Invalid Windows path" };
  }
  const error = await shell.openPath(value);
  return error ? { ok: false, error } : { ok: true };
});

ipcMain.on("echo:show-notification", (event, { id, title, body, tag } = {}) => {
  // Keep this check in the privileged process so renderer focus races cannot
  // cause an alert while the desktop window is active.
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isFocused()) return;

  const previous = tag && notificationState.get(`tag:${tag}`);
  if (previous) {
    clearTimeout(previous.timer);
    previous.notification.close();
    notificationState.delete(previous.id);
  }

  const notification = new Notification({
    title: String(title || "Echo"),
    body: String(body || ""),
    icon: appIconPath(),
    urgency: "normal",
  });
  const state = {
    id,
    notification,
    timer: setTimeout(() => {
      notification.close();
      notificationState.delete(id);
      if (tag) notificationState.delete(`tag:${tag}`);
    }, NOTIFICATION_LIFETIME_MS),
  };
  notificationState.set(id, state);
  if (tag) notificationState.set(`tag:${tag}`, state);

  notification.on("click", () => {
    clearTimeout(state.timer);
    notification.close();
    notificationState.delete(id);
    if (tag) notificationState.delete(`tag:${tag}`);
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.show();
    mainWindow.focus();
    event.sender.send("echo:notification-click", id);
  });
  notification.show();
});

app.whenReady().then(() => {
  app.setName("Echo");
  Menu.setApplicationMenu(null);
  launchedAfterUpdate = consumePendingUpdate() || launchedAfterUpdate;
  initializeDesktopUpdates();
  const url = backendUrl() || (process.env.ELECTRON_START_URL ? "http://localhost:4000" : null);
  if (url) createWindow(url, process.env.ELECTRON_START_URL || null);
  else showSetupWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0 && backendUrl()) {
      createWindow(backendUrl(), process.env.ELECTRON_START_URL || null);
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
