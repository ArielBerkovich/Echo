import { loadUserDirectory } from "./lib/userDirectory.js";
import { readString, writeString } from "./lib/storage.js";
import { translations } from "./lib/i18n.js";

// Thin fetch wrapper that attaches the auth token and unwraps JSON / errors.
const TOKEN_KEY = "echo.token";
const authExpiredListeners = new Set();

export function subscribeAuthExpired(listener) {
  authExpiredListeners.add(listener);
  return () => authExpiredListeners.delete(listener);
}

function notifyAuthExpired(path) {
  if (!getToken() || (path.startsWith("/auth/") && path !== "/auth/me")) return;
  for (const listener of authExpiredListeners) listener();
}

export function getToken() {
  return readString(TOKEN_KEY);
}

export function setToken(token) {
  writeString(TOKEN_KEY, token || null);
  if (typeof window !== "undefined" && window.echoDesktopAuth) {
    const operation = token
      ? window.echoDesktopAuth.saveToken(token)
      : window.echoDesktopAuth.clearToken();
    // Persisting native credentials must never delay or break the UI auth flow.
    Promise.resolve(operation).catch(() => {});
  }
}

export async function restoreNativeToken() {
  if (typeof window === "undefined" || !window.echoDesktopAuth || getToken()) return getToken();
  try {
    const token = await window.echoDesktopAuth.loadToken();
    if (token) writeString(TOKEN_KEY, token);
  } catch {
    /* Native credential storage is an optional recovery path. */
  }
  return getToken();
}

function authHeaders(extra = {}) {
  const headers = { ...extra };
  if (typeof window !== "undefined" && window.echoDesktopApps) headers["X-Echo-App-Channels"] = "1";
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export function getBackendUrl() {
  const configured = typeof window !== "undefined" ? window.echoDesktopConfig?.backendUrl : "";
  return configured ? configured.replace(/\/+$/, "") : "";
}

export function rhssoLoginUrl() {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  if (typeof window !== "undefined" && window.echoDesktopAuth) {
    return `${getBackendUrl()}/api/auth/rhsso/login`;
  }
  const query = origin ? `?origin=${encodeURIComponent(origin)}` : "";
  return `${getBackendUrl()}/api/auth/rhsso/login${query}`;
}

// The backend returns the Echo session in the URL fragment so it is never
// sent in an HTTP request or proxy access log. Consume and erase it promptly.
export function consumeRhssoCallback() {
  if (typeof window === "undefined") return "";
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const token = params.get("rhsso_token");
  const error = params.get("rhsso_error") || "";
  if (!token && !error) return "";
  if (token) setToken(token);
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  return error;
}

function apiUrl(path) {
  return `${getBackendUrl()}/api${path}`;
}

function unreachableError() {
  const wrapped = new Error("We couldn't reach Echo right now. Check your connection and try again.");
  wrapped.isNetworkError = true;
  wrapped.backendUrl = getBackendUrl();
  return wrapped;
}

function friendlyErrorMessage(status, serverMessage, path, errorLabel) {
  const language = readString("echo.language") === "he" ? "he" : "en";
  if (status >= 500) {
    if (/\/messages\/[^/]+\/thread-summary$/.test(path)) {
      return serverMessage || (status === 504
        ? "The summary took too long. Try again, or increase the provider timeout if you use a local model."
        : "The summary provider couldn't complete this request. Please try again.");
    }
    if (path === "/auth/login") return "We couldn't sign you in right now. Please try again in a moment.";
    if (path === "/auth/register") return "We couldn't create your account right now. Please try again in a moment.";
    if (path.startsWith("/integrations/allure")) return serverMessage || "Allure could not be reached. Check the service URL and credentials.";
    return translations[language].genericError;
  }
  if (status === 401) {
    if (path.startsWith("/auth/migration")) {
      return serverMessage || "This migration attempt expired. Please start again.";
    }
    return path === "/auth/login"
      ? "That username or password doesn't look right."
      : "Your session may have expired. Please sign in again.";
  }
  if (status === 403) {
    return translations[language].permissionDenied;
  }
  if (status === 404) return "We couldn't find what you were looking for.";
  if (status === 408 || status === 429) return "That took a little too long. Please try again.";
  return serverMessage || `${errorLabel} couldn't be completed. Please try again.`;
}

async function parseResponse(res, errorLabel, path) {
  let data;
  try {
    data = await res.json();
  } catch {
    if (res.ok) {
      const error = new Error("Echo returned an invalid response. Please try again.");
      error.status = 502;
      throw error;
    }
    data = {};
  }
  if (!res.ok) {
    if (res.status === 401) notifyAuthExpired(path);
    const error = new Error(friendlyErrorMessage(res.status, data.error, path, errorLabel));
    error.status = res.status;
    Object.assign(error, data);
    throw error;
  }
  return data;
}

async function request(path, { method = "GET", body, signal } = {}) {
  const hasBody = body !== undefined;
  const requestUrl = apiUrl(path);

  try {
    const res = await fetch(requestUrl, {
      method,
      signal,
      credentials: "include",
      headers: authHeaders(hasBody ? { "Content-Type": "application/json" } : {}),
      body: hasBody ? JSON.stringify(body) : undefined,
    });

    return parseResponse(res, "Request", path);
  } catch (error) {
    if (error.status || error.name === "AbortError") throw error;
    throw unreachableError();
  }
}

async function requestMigration(action, body?) {
  const path = `/auth/migration/${action}`;
  const nativeAuth = window.echoDesktopAuth;
  if (window.location.protocol !== "file:" || !nativeAuth?.accountMigration) {
    return request(path, { method: action === "status" ? "GET" : "POST", body });
  }

  let result;
  try {
    result = await nativeAuth.accountMigration(action, body);
  } catch {
    throw unreachableError();
  }
  return parseResponse(new Response(result.body, { status: result.status }), "Request", path);
}

async function requestMultipart(path, form, errorLabel) {
  const requestUrl = apiUrl(path);
  try {
    const res = await fetch(requestUrl, {
      method: "POST",
      credentials: "include",
      headers: authHeaders(),
      body: form,
    });

    return parseResponse(res, errorLabel, path);
  } catch (error) {
    if (error.status) throw error;
    throw unreachableError();
  }
}

// Fetch an authenticated attachment without first materializing it as a blob
// URL. Consumers that only need a bounded preview can supply a Range header.
export function fetchFile(path, { headers = {}, signal } = {}) {
  return fetch(`${getBackendUrl()}${path}`, {
    method: "GET",
    credentials: "include",
    headers: authHeaders(headers),
    signal,
  });
}

async function download(path, errorLabel) {
  const requestUrl = apiUrl(path);
  try {
    const res = await fetch(requestUrl, {
      method: "GET",
      credentials: "include",
      headers: authHeaders(),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const error = new Error(friendlyErrorMessage(res.status, data.error, path, errorLabel));
      error.status = res.status;
      throw error;
    }
    const contentDisposition = res.headers.get("Content-Disposition") || "";
    const filename = contentDisposition.match(/filename="?([^";]+)"?/i)?.[1] || "echo-notifier.hpi";
    return { blob: await res.blob(), filename };
  } catch (error) {
    if (error.status) throw error;
    throw unreachableError();
  }
}

// Multipart upload (kept separate from `request` so the browser sets the
// multipart boundary itself — don't add a Content-Type header here).
async function uploadFiles(files, onProgress = null) {
  const form = new FormData();
  for (const f of files) form.append("files", f);

  if (!onProgress) return requestMultipart("/uploads", form, "Upload");

  // Fetch does not provide upload progress. One multipart request covers the batch.
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", apiUrl("/uploads"));
    xhr.withCredentials = true;
    for (const [name, value] of Object.entries(authHeaders())) xhr.setRequestHeader(name, String(value));
    xhr.upload.onprogress = ({ loaded, total, lengthComputable }) => {
      if (lengthComputable && total) onProgress(Math.floor(loaded * 100 / total));
    };
    xhr.onerror = xhr.onabort = () => reject(unreachableError());
    xhr.onload = () => {
      const response = new Response(xhr.responseText || null, { status: xhr.status });
      parseResponse(response, "Upload", "/uploads").then(resolve, reject);
    };
    xhr.send(form);
  });
}

// Register a custom emoji (multipart: name + image/GIF file).
async function createEmoji(name, file) {
  const form = new FormData();
  form.append("name", name);
  form.append("file", file);

  return requestMultipart("/emojis", form, "Could not add emoji");
}

export const api = {
  getReminders: (signal?: AbortSignal) => request("/reminders", { signal }),
  setReminder: (messageId: string, dueAt: string) => request("/reminders", { method: "POST", body: { messageId, dueAt } }),
  snoozeReminder: (id: string, dueAt: string) => request(`/reminders/${encodeURIComponent(id)}`, { method: "PATCH", body: { dueAt } }),
  claimReminder: (id: string, dueAt: string, claimId: string) => request(`/reminders/${encodeURIComponent(id)}/notify`, { method: "POST", body: { dueAt, claimId } }),
  removeReminder: (id: string, dueAt?: string) => request(`/reminders/${encodeURIComponent(id)}`, { method: "DELETE", ...(dueAt ? { body: { dueAt } } : {}) }),
  calendarMeetings: (start: string, end: string, firstDay: string, endDay: string, person: string | null, signal?: AbortSignal) =>
    request(`/calendar/meetings?${new URLSearchParams({ start, end, firstDay, endDay, ...(person ? { person } : {}) })}`, { signal }),
  createCalendarMeeting: (body) => request("/calendar/meetings", { method: "POST", body }),
  rescheduleCalendarMeeting: (id: string, body) => request(`/calendar/meetings/${id}/time`, { method: "PATCH", body }),
  updateCalendarMeeting: (id: string, body) => request(`/calendar/meetings/${id}`, { method: "PATCH", body }),
  calendarReminders: (signal?: AbortSignal) => request("/calendar/reminders", { signal }),
  calendarInbox: (signal?: AbortSignal) => request("/calendar/inbox", { signal }),
  cancelCalendarMeeting: (id: string, scope: string) => request(`/calendar/meetings/${id}?scope=${scope}`, { method: "DELETE" }),
  calendarRsvp: (id: string, status: string, scope: string) => request(`/calendar/meetings/${id}/rsvp`, { method: "PUT", body: { status, scope } }),
  calendarAvailability: (body) => request("/calendar/availability", { method: "POST", body }),
  calendar: (month: string, signal?: AbortSignal) => request(`/calendar?month=${encodeURIComponent(month)}`, { signal }),
  getHonorsRecipients: () => request("/honors/recipients"),
  getHonorsNotifications: () => request("/honors/notifications"),
  dismissHonorsNotification: (id) => request(`/honors/notifications/${encodeURIComponent(id)}`, { method: "PATCH" }),
  getHonors: () => request("/honors"),
  createHonorsMedal: (payload) => request("/honors/medals", { method: "POST", body: payload }),
  getHonorsAwards: (userId) => request(`/honors/users/${encodeURIComponent(userId)}`),
  getHonorsConfig: () => request("/honors/admin/config"),
  setHonorsMedalGivers: (medalGiverIds) => request("/honors/admin/config", { method: "PUT", body: { medalGiverIds } }),
  awardHonorsMedal: (userId, payload) => request(`/honors/users/${encodeURIComponent(userId)}/awards`, { method: "POST", body: payload }),
  revokeHonorsAward: (awardId) => request(`/honors/awards/${encodeURIComponent(awardId)}`, { method: "DELETE" }),
  getAIIntegration: () => request("/integrations/ai"),
  saveAIIntegration: (settings) => request("/integrations/ai", { method: "PUT", body: settings }),
  getRuntimeConfig: () => request("/config"),
  rephraseMessage: (text, signal) => request("/ai/rephrase", { method: "POST", body: { text }, signal }),
  summarizeThread: (channelId, msgId, signal) => request(`/channels/${channelId}/messages/${msgId}/thread-summary`, { method: "POST", signal }),
  register: (payload) => request("/auth/register", { method: "POST", body: payload }),
  login: (payload) => request("/auth/login", { method: "POST", body: payload }),
  startMigration: (payload) =>
    requestMigration("start", payload),
  migrationStatus: () => requestMigration("status"),
  attachMigrationSource: (payload) =>
    requestMigration("attach-source", payload),
  createRhssoUser: (payload) =>
    requestMigration("create-rhsso-user", payload),
  confirmMigration: (payload) =>
    requestMigration("confirm", payload),
  requestPasswordHelp: (username) =>
    request("/auth/forgot-password", { method: "POST", body: { username } }),
  setupStatus: () => request("/auth/setup-status"),
  usernameOptions: (firstName, lastName, username) =>
    request(`/auth/username-options?firstName=${encodeURIComponent(firstName)}&lastName=${encodeURIComponent(lastName)}&username=${encodeURIComponent(username)}`),
  me: () => request("/auth/me"),
  getNotificationSettings: () => request("/users/notification-settings"),
  updateNotificationSettings: (payload) => request("/users/notification-settings", { method: "PUT", body: payload }),
  setThreadFollow: (channelId, threadId, following) => request(`/channels/${encodeURIComponent(channelId)}/threads/${encodeURIComponent(threadId)}/follow`, { method: "PUT", body: { following } }),
  getWorkspace: () => request("/workspace"),
  claimOrganizationAnniversary: (date: string, claimId: string) => request("/users/me/organization-anniversary", {
    method: "POST",
    body: { date, claimId },
  }),
  updateWorkspace: (payload) => request("/workspace", { method: "PATCH", body: payload }),
  getMentionWebhook: () => request("/mention-webhook"),
  saveMentionWebhook: (payload) => request("/mention-webhook", { method: "PUT", body: payload }),
  deleteMentionWebhook: () => request("/mention-webhook", { method: "DELETE" }),
  getAzureDevOpsIntegration: () => request("/integrations/azure-devops"),
  getAzureWorkItemsIntegration: () => request("/integrations/azure-devops/work-items"),
  saveAzureWorkItemsIntegration: (payload) => request("/integrations/azure-devops/work-items", { method: "PATCH", body: payload }),
  resolveAzureWorkItems: (ids) => request(`/integrations/azure-devops/work-items/resolve?ids=${encodeURIComponent(ids.join(","))}`),
  getAllureIntegration: () => request("/integrations/allure"),
  downloadJenkinsPlugin: () => download("/integrations/jenkins/download", "Jenkins plugin download"),
  discoverAllureProjects: (payload) => request("/integrations/allure/discover", { method: "POST", body: payload }),
  updateAllureIntegration: (payload) => request("/integrations/allure", { method: "PATCH", body: payload }),
  syncAllureIntegration: () => request("/integrations/allure/sync", { method: "POST" }),
  getAllureReportUrl: (projectId) => request(`/integrations/allure/projects/${encodeURIComponent(projectId)}/report-url`),
  getAllureReportVersion: (projectId) => request(`/integrations/allure/projects/${encodeURIComponent(projectId)}/report-version`),
  createAzureDevOpsIntegration: (name = "Azure DevOps") =>
    request("/integrations/azure-devops", { method: "POST", body: { name } }),
  regenerateAzureDevOpsToken: (id) =>
    request(`/integrations/azure-devops/${encodeURIComponent(id)}/token`, { method: "POST" }),
  updateAzureDevOpsIntegration: (id, payload) =>
    request(`/integrations/azure-devops/${encodeURIComponent(id)}`, { method: "PATCH", body: payload }),
  listUsers: ({ page = 0, limit = 100, query, signal } = {}) => {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (query) params.set("q", query);
    return request(`/users?${params}`, { signal });
  },
  listAllUsers: ({ signal } = {}) => loadUserDirectory(api.listUsers, { signal }),
  listAdminUsers: ({ page = 0, limit = 100, query } = {}) => {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (query) params.set("q", query);
    return request(`/admin/users?${params}`);
  },
  setUserHidden: (userId, hidden) => request(`/admin/users/${encodeURIComponent(userId)}/hidden`, { method: "PATCH", body: { hidden } }),
  setUserDeprecated: (userId, deprecated) => request(`/admin/users/${encodeURIComponent(userId)}/deprecated`, { method: "PATCH", body: { deprecated } }),
  listMentionGroups: () => request("/groups?view=mentions"),
  listGroups: ({ page = 0, limit = 100 } = {}) =>
    request(`/groups?page=${page}&limit=${limit}`),
  getGroup: (groupId, legacyId) => request(`/groups/${encodeURIComponent(legacyId || groupId)}`),
  createGroup: (payload) => request("/groups", { method: "POST", body: payload }),
  updateGroup: (groupId, payload) => request(`/groups/${encodeURIComponent(groupId)}`, { method: "PATCH", body: payload }),
  deleteGroup: (groupId) => request(`/groups/${encodeURIComponent(groupId)}`, { method: "DELETE" }),
  addGroupMember: (groupId, userId) => request(`/groups/${encodeURIComponent(groupId)}/members`, { method: "POST", body: { userId } }),
  removeGroupMember: (groupId, userId) => request(`/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}`, { method: "DELETE" }),
  leaveGroup: (groupId) => request(`/groups/${encodeURIComponent(groupId)}/leave`, { method: "POST" }),
  transferGroup: (groupId, userId) => request(`/groups/${encodeURIComponent(groupId)}/transfer`, { method: "POST", body: { userId } }),
  getUser: (userId) => request(`/users/${encodeURIComponent(userId)}`),
  listChannels: () => request("/channels"),
  listAllChannels: () => request("/channels?scope=all"),
  browseChannels: ({ q = "", membership = "all", cursor = "", limit = 50 } = {}) => {
    const params = new URLSearchParams({
      scope: "all",
      catalog: "1",
      membership,
      limit: String(limit),
    });
    if (q) params.set("q", q);
    if (cursor) params.set("cursor", cursor);
    return request(`/channels?${params.toString()}`);
  },
  findMentionChannels: (q) => request(`/channels/mention-suggestions?q=${encodeURIComponent(q)}`),
  getChannelByName: (name) => request(`/channels/by-name/${encodeURIComponent(name)}`),
  getChannel: (id) => request(`/channels/${id}`),
  createChannel: (name, type = "public", readOnly = false, appUrl = "", isApp = false) =>
    request("/channels", {
      method: "POST",
      body: { name, type, ...(isApp ? { kind: "app", appUrl } : {}), ...(readOnly ? { readOnly: true } : {}) },
    }),
  joinChannel: (id) => request(`/channels/${id}/join`, { method: "POST" }),
  addChannelMember: (id, userId) =>
    request(`/channels/${id}/members`, { method: "POST", body: { userId } }),
  promoteChannelManager: (id, userId) =>
    request(`/channels/${id}/managers`, { method: "POST", body: { userId } }),
  removeChannelMember: (id, userId) =>
    request(`/channels/${id}/members/${userId}`, { method: "DELETE" }),
  leaveChannel: (id, managerId) =>
    request(`/channels/${id}/leave`, { method: "POST", body: managerId ? { managerId } : {} }),
  setChannelArchived: (id, archived) => request(`/channels/${id}/archive`, { method: "POST", body: { archived } }),
  deleteChannel: (id) => request(`/channels/${id}`, { method: "DELETE" }),
  checkChannelNameAvailability: (id, name) =>
    request(`/channels/${id}/name-availability?name=${encodeURIComponent(name)}`),
  setChannelVisibility: (id, type) =>
    request(`/channels/${id}`, { method: "PATCH", body: { type } }),
  setChannelInfo: (id, patch) =>
    request(`/channels/${id}`, { method: "PATCH", body: patch }),
  getMessages: (id, { around, before } = {}) => {
    const qs = around
      ? `?around=${encodeURIComponent(around)}`
      : before
      ? `?before=${encodeURIComponent(before)}`
      : "";
    return request(`/channels/${id}/messages${qs}`).then((result) => {
      if (!Array.isArray(result?.messages)) throw new Error("Echo returned an invalid message history.");
      return result;
    });
  },
  searchMessages: (q, page = 0, sort = "relevance") =>
    request(`/search/messages?q=${encodeURIComponent(q)}&page=${page}&sort=${sort}`),
  markRead: (id, thread = null) =>
    request(`/channels/${id}/read`, { method: "POST", body: thread ? { thread } : undefined }),
  getThread: (channelId, msgId) =>
    request(`/channels/${channelId}/messages/${msgId}/thread`).then((result) => {
      if (!Array.isArray(result?.replies)) throw new Error("Echo returned an invalid thread.");
      return result;
    }),
  voteSurvey: (channelId, messageId, optionIds) =>
    request(`/channels/${channelId}/messages/${messageId}/survey-vote`, {
      method: "POST",
      body: { optionIds },
    }),
  respondToMessageAction: (channelId, messageId, actionId, decision) =>
    request(`/channels/${channelId}/messages/${messageId}/actions/${encodeURIComponent(actionId)}/respond`, { method: "POST", body: { decision } }),
  submitQuestionnaire: (channelId, messageId, answers) =>
    request(`/channels/${channelId}/messages/${messageId}/questionnaire-submit`, { method: "POST", body: { answers } }),
  toggleReaction: (channelId, messageId, emoji, present) =>
    request(`/channels/${channelId}/messages/${messageId}/reactions`, {
      method: "POST",
      body: { emoji, ...(typeof present === "boolean" ? { present } : {}) },
    }),
  getPinned: (channelId) => request(`/channels/${channelId}/pinned`),
  getFiles: (channelId, { before = "", limit = 50 } = {}) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (before) params.set("before", before);
    return request(`/channels/${channelId}/files?${params.toString()}`);
  },
  listDms: () => request("/dms"),
  openDm: (userId) => request("/dms", { method: "POST", body: Array.isArray(userId) ? { userIds: userId } : { userId } }),
  renameGroupDm: (id, name) => request(`/dms/${id}`, { method: "PATCH", body: { name } }),
  convertGroupDm: (id, payload) => request(`/dms/${id}/convert`, { method: "POST", body: payload }),
  hideDm: (id) => request(`/dms/${id}`, { method: "DELETE" }),
  getActivity: () => request("/activity"),
  markActivityRead: (items) => request("/activity/read", { method: "POST", body: { items } }),
  clearActivity: () => request("/activity", { method: "DELETE" }),
  deleteActivity: (id) => request(`/activity/${encodeURIComponent(id)}`, { method: "DELETE" }),
  getSaved: () => request("/saved"),
  toggleSaved: (messageId) => request(`/saved/${messageId}`, { method: "POST" }),
  getStarred: async () => {
    const result = await request("/users/vips");
    return { ...result, starredIds: result.vipIds, starredChannelIds: result.channelIds || [] };
  },
  toggleStarred: async (userId) => {
    const result = await request(`/users/${userId}/vip`, { method: "POST" });
    return { ...result, starred: result.vip };
  },
  toggleChannelStarred: (channelId) =>
    request(`/channels/${encodeURIComponent(channelId)}/star`, { method: "POST" }),
  claimBirthdayCelebration: (date: string, claimId: string) => request("/users/me/birthday-celebration", {
    method: "POST",
    body: { date, claimId },
  }),
  markOnboarded: () => request("/users/me/onboarded", { method: "POST" }),
  scheduleMessage: (channelId, payload) =>
    request("/scheduled", { method: "POST", body: { channelId, ...payload } }),
  listScheduled: (channelId) =>
    request(`/scheduled${channelId ? `?channelId=${encodeURIComponent(channelId)}` : ""}`),
  updateScheduled: (id, payload) => request(`/scheduled/${id}`, { method: "PATCH", body: payload }),
  cancelScheduled: (id) => request(`/scheduled/${id}`, { method: "DELETE" }),
  uploadFiles,
  listEmojis: () => request("/emojis"),
  createEmoji,
  updateProfile: (payload) => request("/users/me", { method: "PATCH", body: payload }),
  getApiToken: () => request("/users/me/api-token"),
  // Change your own password. `currentPassword` is omitted only when finishing
  // an admin-issued one-time-password reset (the user is already signed in).
  changePassword: (currentPassword, newPassword) =>
    request("/users/me/password", { method: "PATCH", body: { currentPassword, newPassword } }),
  // Admin: issue a one-time password for a user. Returns { tempPassword }.
  adminResetPassword: (userId) =>
    request(`/admin/users/${userId}/reset-password`, { method: "POST" }),
  adminIssuePasswordHelp: (messageId) =>
    request(`/admin/password-help/${messageId}/issue`, { method: "POST" }),
  adminAnalytics: (days = 30) => request(`/admin/analytics?days=${encodeURIComponent(days)}`),
};
