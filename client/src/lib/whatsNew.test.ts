import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  getWhatsNewRelease,
  getWhatsNewReleases,
  hasSeenWhatsNew,
  isNativeDesktop,
  isWhatsNewPreview,
  markWhatsNewSeen,
  whatsNewStorageKey,
} from "./whatsNew.js";

const originalWindow = globalThis.window;
const originalLocalStorage = globalThis.localStorage;

function installBrowser({ version = "0.38.0", values = {} } = {}) {
  const storage = new Map(Object.entries(values));
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  } as Storage;
  globalThis.window = { echoDesktopConfig: { appVersion: version } } as Window & typeof globalThis;
  return storage;
}

afterEach(() => {
  globalThis.window = originalWindow;
  globalThis.localStorage = originalLocalStorage;
});

describe("What's new release content", () => {
  it("matches authored content to the desktop version", () => {
    assert.equal(getWhatsNewRelease("0.71.0")?.id, "0.71.0");
    assert.deepEqual(
      getWhatsNewRelease("0.71.0")?.items.map(({ title }) => title),
      ["Sidebar indicators", "Unread messages in background tabs", "Remove a search filter", "Workspace sizing"],
    );
    assert.equal(getWhatsNewRelease("0.70.0")?.id, "0.70.0");
    assert.deepEqual(
      getWhatsNewRelease("0.70.0")?.items.map(({ title }) => title),
      ["Refreshed navigation and sign-in", "App Channel stars", "Desktop full-screen shortcut"],
    );
    assert.equal(getWhatsNewRelease("0.69.0")?.id, "0.69.0");
    assert.deepEqual(
      getWhatsNewRelease("0.69.0")?.items.map(({ title }) => title),
      ["Action requests", "Questionnaires", "Calendar API documentation"],
    );
    assert.equal(getWhatsNewRelease("0.68.0")?.id, "0.68.0");
    assert.deepEqual(
      getWhatsNewRelease("0.68.0")?.items.map(({ title }) => title),
      ["Multi-message forwarding"],
    );
    assert.equal(getWhatsNewRelease("0.67.0")?.id, "0.67.0");
    assert.deepEqual(
      getWhatsNewRelease("0.67.0")?.items.map(({ title }) => title),
      ["App Channels", "Channel archiving", "Attachment drafts"],
    );
    assert.equal(getWhatsNewRelease("0.66.0")?.id, "0.66.0");
    assert.deepEqual(
      getWhatsNewRelease("0.66.0")?.items.map(({ title }) => title),
      ["Workspace analytics", "Windows file and folder links"],
    );
    assert.equal(getWhatsNewRelease("0.65.0")?.id, "0.65.0");
    assert.deepEqual(
      getWhatsNewRelease("0.65.0")?.items.map(({ title }) => title),
      ["Echo Calendar", "Reminders", "Medal giver picker"],
    );
    assert.equal(getWhatsNewRelease("0.64.0")?.id, "0.64.0");
    assert.deepEqual(
      getWhatsNewRelease("0.64.0")?.items.map(({ title }) => title),
      ["Echo emblems"],
    );
    assert.equal(getWhatsNewRelease("0.63.0")?.id, "0.63.0");
    assert.deepEqual(
      getWhatsNewRelease("0.63.0")?.items.map(({ title }) => title),
      ["Custom medal designer", "Medal emblems"],
    );
    assert.equal(getWhatsNewRelease("0.62.0")?.id, "0.62.0");
    assert.deepEqual(
      getWhatsNewRelease("0.62.0")?.items.map(({ title }) => title),
      ["Echo Honors", "Birthday and work anniversary celebrations", "Last seen online"],
    );
    assert.equal(getWhatsNewRelease("0.61.1")?.id, "0.61.1");
    assert.deepEqual(
      getWhatsNewRelease("0.61.1")?.items.map(({ title }) => title),
      ["Celebration display"],
    );
    assert.equal(getWhatsNewRelease("0.61.0")?.id, "0.61.0");
    assert.deepEqual(
      getWhatsNewRelease("0.61.0")?.items.map(({ title }) => title),
      ["Birthdays and work anniversaries"],
    );
    assert.equal(getWhatsNewRelease("0.60.0")?.id, "0.60.0");
    assert.deepEqual(
      getWhatsNewRelease("0.60.0")?.items.map(({ title }) => title),
      ["Password recovery for RHSSO accounts"],
    );
    assert.equal(getWhatsNewRelease("0.59.0")?.id, "0.59.0");
    assert.deepEqual(
      getWhatsNewRelease("0.59.0")?.items.map(({ title }) => title),
      ["Fix search with hidden users"],
    );
    assert.equal(getWhatsNewRelease("0.58.0")?.id, "0.58.0");
    assert.deepEqual(
      getWhatsNewRelease("0.58.0")?.items.map(({ title }) => title),
      ["User visibility controls", "AI rephrasing controls", "Desktop startup", "RHSSO account matching"],
    );
    assert.equal(getWhatsNewRelease("0.57.0")?.id, "0.57.0");
    assert.deepEqual(
      getWhatsNewRelease("0.57.0")?.items.map(({ title }) => title),
      ["AI message rephrasing"],
    );
    assert.equal(getWhatsNewRelease("0.56.1")?.id, "0.56.1");
    assert.deepEqual(
      getWhatsNewRelease("0.56.1")?.items.map(({ title }) => title),
      ["Consecutive mentions"],
    );
    assert.equal(getWhatsNewRelease("0.56.0")?.id, "0.56.0");
    assert.deepEqual(
      getWhatsNewRelease("0.56.0")?.items.map(({ title }) => title),
      ["Composer history navigation", "AI summary presentation"],
    );
    assert.equal(getWhatsNewRelease("0.55.0")?.id, "0.55.0");
    assert.deepEqual(
      getWhatsNewRelease("0.55.0")?.items.map(({ title }) => title),
      [
        "REST message editing",
        "Workspace navigation shortcuts",
        "Persistent desktop zoom shortcuts",
        "Markdown thread summaries",
        "Reliability improvements",
      ],
    );
    assert.equal(getWhatsNewRelease("0.54.0")?.id, "0.54.0");
    assert.deepEqual(
      getWhatsNewRelease("0.54.0")?.items.map(({ title }) => title),
      ["Notification display preference", "Search by display name", "Private channel lists"],
    );
    assert.equal(getWhatsNewRelease("0.53.0")?.id, "0.53.0");
    assert.deepEqual(
      getWhatsNewRelease("0.53.0")?.items.map(({ title }) => title),
      ["Add groups to channels", "Group memberships in profiles", "Custom Azure DevOps links"],
    );
    assert.equal(getWhatsNewRelease("0.52.0")?.id, "0.52.0");
    assert.deepEqual(
      getWhatsNewRelease("0.52.0")?.items.map(({ title }) => title),
      ["Azure DevOps work item links", "Channel member counts"],
    );
    assert.equal(getWhatsNewRelease("0.50.1")?.id, "0.50.1");
    assert.deepEqual(
      getWhatsNewRelease("0.50.1")?.items.map(({ title }) => title),
      ["Stability improvements"],
    );
    assert.equal(getWhatsNewRelease("0.50.0")?.id, "0.50.0");
    assert.deepEqual(
      getWhatsNewRelease("0.50.0")?.items.map(({ title }) => title),
      ["Rose theme"],
    );
    assert.equal(getWhatsNewRelease("0.49.0")?.id, "0.49.0");
    assert.deepEqual(
      getWhatsNewRelease("0.49.0")?.items.map(({ title }) => title),
      ["Full-screen desktop view"],
    );
    assert.equal(getWhatsNewRelease("0.48.0")?.id, "0.48.0");
    assert.deepEqual(
      getWhatsNewRelease("0.48.0")?.items.map(({ title }) => title),
      ["AI thread summary settings", "GIF custom emoji uploads", "Interface refinements"],
    );
    assert.equal(getWhatsNewRelease("0.47.1")?.id, "0.47.1");
    assert.deepEqual(
      getWhatsNewRelease("0.47.1")?.items.map(({ title }) => title),
      ["Thread summary configuration"],
    );
    assert.equal(getWhatsNewRelease("0.47.0")?.id, "0.47.0");
    assert.deepEqual(
      getWhatsNewRelease("0.47.0")?.items.map(({ title }) => title),
      ["Thread catch-up summaries", "Composer formatting"],
    );
    assert.equal(getWhatsNewRelease("0.46.0")?.id, "0.46.0");
    assert.deepEqual(
      getWhatsNewRelease("0.46.0")?.items.map(({ title }) => title),
      ["Recent channels", "User archiving", "Visual improvements", "Composer and text fixes"],
    );
    assert.equal(getWhatsNewRelease("0.45.0")?.id, "0.45.0");
    assert.deepEqual(
      getWhatsNewRelease("0.45.0")?.items.map(({ title }) => title),
      ["Unread conversations"],
    );
    assert.equal(getWhatsNewRelease("0.44.0")?.id, "0.44.0");
    assert.deepEqual(
      getWhatsNewRelease("0.44.0")?.items.map(({ title }) => title),
      ["UI improvements"],
    );
    assert.equal(getWhatsNewRelease("0.43.0")?.id, "0.43.0");
    assert.deepEqual(
      getWhatsNewRelease("0.43.0")?.items.map(({ title }) => title),
      ["Echo MCP integration", "Conversation notification controls", "Image editing"],
    );
    assert.equal(getWhatsNewRelease("0.42.0")?.id, "0.42.0");
    assert.deepEqual(
      getWhatsNewRelease("0.42.0")?.items.map(({ title }) => title),
      ["Thread timestamps", "UI improvements", "Bug fixes"],
    );
    assert.equal(getWhatsNewRelease("0.41.0")?.id, "0.41.0");
    assert.deepEqual(
      getWhatsNewRelease("0.41.0")?.items.map(({ title }) => title),
      ["UI improvements"],
    );
    assert.equal(getWhatsNewRelease("0.40.0")?.id, "0.40.0");
    assert.deepEqual(
      getWhatsNewRelease("0.40.0")?.items.map(({ title }) => title),
      ["Also send to channel", "Seamless Echo updates"],
    );
    assert.equal(getWhatsNewRelease("0.39.0")?.id, "0.39.0");
    assert.deepEqual(
      getWhatsNewRelease("0.39.0")?.items.map(({ title }) => title),
      ["Groups", "Channel renames", "Outdated browser warnings", "Right-to-left chats"],
    );
    assert.equal(getWhatsNewRelease("0.38.0"), null);
    assert.equal(getWhatsNewRelease("9.9.9"), null);
  });

  it("provides the upcoming release in browser preview mode", () => {
    installBrowser();
    globalThis.window = { location: { search: "?whats-new-preview=1" } } as Window & typeof globalThis;
    assert.equal(isWhatsNewPreview(), true);
    assert.deepEqual(getWhatsNewReleases("0.39.0", true).map(({ id }) => id), ["0.71.0", "0.70.0", "0.69.0", "0.68.0", "0.67.0", "0.66.0", "0.65.0", "0.64.0", "0.63.0", "0.62.0", "0.61.1", "0.61.0", "0.60.0", "0.59.0", "0.58.0", "0.57.0", "0.56.1", "0.56.0", "0.55.0", "0.54.0", "0.53.0", "0.52.0", "0.50.1", "0.50.0", "0.49.0", "0.48.0", "0.47.1", "0.47.0", "0.46.0", "0.45.0", "0.44.0", "0.43.0", "0.42.0", "0.41.0", "0.40.0", "0.39.0"]);
  });

  it("returns all authored releases for a known desktop version", () => {
    assert.deepEqual(getWhatsNewReleases("0.40.0").map(({ id }) => id), ["0.71.0", "0.70.0", "0.69.0", "0.68.0", "0.67.0", "0.66.0", "0.65.0", "0.64.0", "0.63.0", "0.62.0", "0.61.1", "0.61.0", "0.60.0", "0.59.0", "0.58.0", "0.57.0", "0.56.1", "0.56.0", "0.55.0", "0.54.0", "0.53.0", "0.52.0", "0.50.1", "0.50.0", "0.49.0", "0.48.0", "0.47.1", "0.47.0", "0.46.0", "0.45.0", "0.44.0", "0.43.0", "0.42.0", "0.41.0", "0.40.0", "0.39.0"]);
  });

  it("only treats the native renderer as a desktop app", () => {
    installBrowser();
    assert.equal(isNativeDesktop(), true);
    globalThis.window = {} as Window & typeof globalThis;
    assert.equal(isNativeDesktop(), false);
  });

  it("persists seen state per release", () => {
    const storage = installBrowser();
    const key = whatsNewStorageKey("0.38.0");
    assert.equal(hasSeenWhatsNew("0.38.0"), false);
    markWhatsNewSeen("0.38.0");
    assert.equal(storage.get(key), "true");
    assert.equal(hasSeenWhatsNew("0.38.0"), true);
    assert.equal(hasSeenWhatsNew("0.39.0"), false);
  });
});
