const { contextBridge, ipcRenderer } = require("electron");
const backendUrl = process.argv.find((arg) => arg.startsWith("--echo-backend-url="))?.slice("--echo-backend-url=".length) || "";
const appVersion = process.argv.find((arg) => arg.startsWith("--echo-app-version="))?.slice("--echo-app-version=".length) || "";
const wasUpdated = process.argv.includes("--echo-was-updated=true");

contextBridge.exposeInMainWorld("echoDesktopNotifications", {
  showNotification(options) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    ipcRenderer.send("echo:show-notification", { ...options, id });
    return id;
  },
  onNotificationClick(handler) {
    const listener = (_event, id) => handler(id);
    ipcRenderer.on("echo:notification-click", listener);
    return () => ipcRenderer.removeListener("echo:notification-click", listener);
  },
});

contextBridge.exposeInMainWorld("echoDesktopConfig", {
  backendUrl,
  appVersion,
  wasUpdated,
  saveBackendUrl(value) {
    return ipcRenderer.invoke("echo:save-backend-url", value);
  },
  changeBackendUrl(value) {
    return ipcRenderer.invoke("echo:change-backend-url", value);
  },
  getFullscreen() {
    return ipcRenderer.invoke("echo:get-fullscreen");
  },
  toggleFullscreen() {
    return ipcRenderer.invoke("echo:toggle-fullscreen");
  },
  ...(process.platform === "win32" && {
    openWindowsPath: (value) => ipcRenderer.invoke("echo:open-windows-path", value),
  }),
  onFullscreenChange(handler) {
    const listener = (_event, fullScreen) => handler(Boolean(fullScreen));
    ipcRenderer.on("echo:fullscreen-changed", listener);
    return () => ipcRenderer.removeListener("echo:fullscreen-changed", listener);
  },
});

contextBridge.exposeInMainWorld("echoDesktopAuth", {
  loadToken() {
    return ipcRenderer.invoke("echo:load-auth-token");
  },
  saveToken(token) {
    return ipcRenderer.invoke("echo:save-auth-token", token);
  },
  clearToken() {
    return ipcRenderer.invoke("echo:clear-auth-token");
  },
  startRhssoLogin() {
    return ipcRenderer.invoke("echo:start-rhsso-login");
  },
  accountMigration(action, payload) {
    return ipcRenderer.invoke("echo:account-migration", action, payload);
  },
});
