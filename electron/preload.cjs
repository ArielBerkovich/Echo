const { contextBridge, ipcRenderer, webFrame } = require("electron");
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
  ...(process.platform === "win32" && {
    openWindowsPath: (value) => ipcRenderer.invoke("echo:open-windows-path", value),
  }),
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

contextBridge.exposeInMainWorld("echoDesktopApps", {
  getZoomFactor: () => webFrame.getZoomFactor(),
  open: (options) => ipcRenderer.invoke("echo:app-channel-open", options),
  setBounds: (key, bounds) => ipcRenderer.send("echo:app-channel-bounds", key, bounds),
  close: (key) => ipcRenderer.send("echo:app-channel-close", key),
  command: (key, command) => ipcRenderer.send("echo:app-channel-command", key, command),
  onState(handler) {
    const listener = (_event, key, state) => handler(key, state);
    ipcRenderer.on("echo:app-channel-state", listener);
    return () => ipcRenderer.removeListener("echo:app-channel-state", listener);
  },
  onError(handler) {
    const listener = (_event, key, message) => handler(key, message);
    ipcRenderer.on("echo:app-channel-error", listener);
    return () => ipcRenderer.removeListener("echo:app-channel-error", listener);
  },
});
