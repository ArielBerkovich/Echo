import { expect, test } from "@playwright/test";
import {
  enableClipboardStub,
  channelRow,
  dmRow,
  messageById,
  messageByText,
  openLocalAuth,
  openRailAction,
  railItem,
  requestAsToken,
  seedWorkspaceFixture,
  slug,
} from "./helpers.js";

let fixture: Awaited<ReturnType<typeof seedWorkspaceFixture>>;

test.beforeEach(async ({ page }) => {
  fixture = await seedWorkspaceFixture(page);
  await enableClipboardStub(page);
});

async function openFreshGeneralMessage(page, key, body) {
  const created = await requestAsToken(page, fixture.alice.token, "/messages/upsert", {
    method: "POST",
    body: {
      channelId: fixture.generalChannel.id,
      body,
      externalKey: `${key}-${fixture.suffix}`,
    },
  });
  await page.goto("/channels/general");
  await expect(page.getByTestId("channel-title")).toContainText("general");
  const message = messageById(page, created.message.id);
  await expect(message).toBeVisible();
  return { id: created.message.id, message };
}

async function expectStaticRailSelection(page, view = "home") {
  await expect(page.getByTestId("rail-active-indicator")).toHaveCount(0);
  const selected = page.getByTestId(`rail-${view}`);
  await expect(selected).toHaveAttribute("aria-current", "page");
  await expect(selected).toHaveClass(/\bactive\b/);
  await expect(selected).toHaveCSS("transition-duration", "0s");
  await expect(selected.getByTestId("rail-icon")).toHaveCSS("animation-name", "none");
}

test("restores an authenticated session into the default channel", async ({ page }) => {
  const composerErrors: string[] = [];
  page.on("console", (message) => {
    const text = message.text();
    if (
      message.type() === "error"
      && text.includes("Composer")
      && (text.includes("hasn't mounted yet") || text.includes("reading 'commands'"))
    ) {
      composerErrors.push(text);
    }
  });

  const earlierChannel = await requestAsToken(page, fixture.alice.token, "/channels", {
    method: "POST",
    body: { name: `aaa-default-check-${fixture.suffix}`, type: "private" },
  });
  try {
    await page.goto("/");

    await expect(page.getByTestId("rail-brand")).toBeVisible();
    await expect(page.getByText("#general", { exact: true })).toBeVisible();
    await expect(page.getByTestId("composer-editor")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("composer-editor")).toBeVisible();
    expect(composerErrors).toEqual([]);
  } finally {
    await requestAsToken(page, fixture.alice.token, `/channels/${earlierChannel.channel.id}`, {
      method: "DELETE",
    });
  }
});

test("keeps the requested page selected while restoring the workspace after refresh", async ({ page }) => {
  await page.goto("/groups");
  await expect(page.getByTestId("groups-panel")).toBeVisible();

  let releaseChannelRequest;
  const channelRequestGate = new Promise((resolve) => { releaseChannelRequest = resolve; });
  let notifyChannelRequestStarted;
  const channelRequestStarted = new Promise((resolve) => { notifyChannelRequestStarted = resolve; });
  await page.route("**/api/channels**", async (route) => {
    notifyChannelRequestStarted();
    await channelRequestGate;
    await route.continue();
  });

  try {
    await page.reload();
    await channelRequestStarted;
    await expect(page.getByTestId("rail-home")).not.toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("workspace-route-loading")).toBeVisible();
    await expect(page.getByTestId("groups-panel")).toHaveCount(0);
  } finally {
    releaseChannelRequest();
  }

  await expect(page.getByTestId("groups-panel")).toBeVisible();
});

test("does not allow Echo images to start native drags", async ({ page }) => {
  await page.goto("/");
  const logo = page.getByTestId("rail-brand").locator("img");
  await expect(logo).toBeVisible();

  const dragWasAllowed = await logo.evaluate((image) => {
    const event = new DragEvent("dragstart", { bubbles: true, cancelable: true });
    return image.dispatchEvent(event);
  });

  expect(dragWasAllowed).toBe(false);
});

test("opens the workspace search pane with Ctrl+F", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("composer-editor")).toBeVisible();

  const searchInput = page.getByTestId("search-input");
  await expect(searchInput).not.toBeFocused();

  await page.keyboard.press("Control+f");

  await expect(searchInput).toBeFocused();
  await expect(page.getByTestId("search-hint")).toBeVisible();
});

test("navigates the channel browser results with arrow keys and Enter", async ({ page }) => {
  const channelName = `keyboard-browser-${fixture.suffix}`;
  const created = await requestAsToken(page, fixture.alice.token, "/channels", {
    method: "POST",
    body: { name: channelName, type: "public" },
  });

  try {
    await page.goto("/");
    await openRailAction(page, "browse");

    const search = page.getByTestId("channel-browser-search");
    await expect(search).toBeFocused();
    await search.fill(channelName);
    const row = page.getByTestId(`browse-channel-${channelName}`);
    await expect(row).toBeVisible();
    await expect(row).toHaveClass(/active/);

    await search.press("ArrowDown");
    await expect(row).toHaveClass(/active/);
    await search.press("Enter");
    await expect(page.getByTestId("channel-browser")).toBeHidden();
    await expect(page.getByTestId("channel-title")).toContainText(channelName);

    await openRailAction(page, "browse");
    await expect(page.getByTestId("channel-browser-search")).toBeFocused();
    await page.getByTestId("channel-browser-search").fill(fixture.projectChannel.name);
    const joinedRow = page.getByTestId(`browse-channel-${fixture.projectChannel.name}`);
    await expect(joinedRow).toBeVisible();
    await expect(joinedRow).toHaveClass(/active/);
    await page.getByTestId("channel-browser-search").press("Enter");
    await expect(page.getByTestId("channel-browser")).toBeHidden();
    await expect(page.getByTestId("channel-title")).toContainText(fixture.projectChannel.name);
  } finally {
    await requestAsToken(page, fixture.alice.token, `/channels/${created.channel.id}`, { method: "DELETE" });
  }
});

test("opens the highlighted channel-detail member with Enter", async ({ page }) => {
  await page.goto(`/channels/${fixture.projectChannel.id}`);
  await page.getByTestId("channel-title").click();

  const details = page.getByTestId("channel-details-dialog");
  await details.getByRole("tab", { name: "Members" }).click();
  const search = details.getByRole("textbox", { name: "Search members" });
  await expect(search).toBeFocused();
  await search.fill(fixture.bob.username);
  const member = details.getByTestId(`channel-details-person-${fixture.bob.id}`);
  await expect(member).toBeVisible();
  await expect(member).toHaveClass(/active/);
  await search.press("Enter");
  await expect(page.getByTestId("profile-modal")).toContainText(fixture.bob.displayName);
});

test("finds joined private channels in the main search", async ({ page }) => {
  const channelName = `private-search-${fixture.suffix}`;
  const created = await requestAsToken(page, fixture.alice.token, "/channels", {
    method: "POST",
    body: { name: channelName, type: "private" },
  });

  try {
    await page.goto("/");
    const search = page.getByTestId("search-input");
    await search.fill(channelName);

    const result = page.getByTestId(`search-channel-${slug(channelName)}`);
    await expect(result).toBeVisible();
    await expect(result).toContainText("channel");
    await expect(result).not.toContainText("Not in channel");
    await result.click();
    await expect(page.getByTestId("channel-title")).toContainText(channelName);
  } finally {
    await requestAsToken(page, fixture.alice.token, `/channels/${created.channel.id}`, {
      method: "DELETE",
    });
  }
});

test("archives and restores a channel while preserving its history", async ({ page }) => {
  const channelName = `archive-flow-${fixture.suffix}`;
  const { channel } = await requestAsToken(page, fixture.alice.token, "/channels", {
    method: "POST",
    body: { name: channelName, type: "private" },
  });

  try {
    await requestAsToken(page, fixture.alice.token, `/channels/${channel.id}/messages`, {
      method: "POST",
      body: { body: "History survives archiving" },
    });
    await page.goto(`/channels/${channel.id}`);
    await expect(page.getByText("History survives archiving", { exact: true })).toBeVisible();

    await page.getByTestId("channel-title").click();
    await page.getByRole("tab", { name: "Actions" }).click();
    await page.getByTestId("channel-archive").click();
    await page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Archive channel", exact: true }) })
      .getByRole("button", { name: "Archive channel", exact: true }).click();

    await expect(page.getByTestId("channel-archived-notice")).toBeVisible();
    await expect(page.getByTestId("composer-editor")).toHaveCount(0);
    await expect(page.getByTestId(`channel-row-${slug(channelName)}`)).toHaveCount(0);
    await expect(page.getByText("History survives archiving", { exact: true })).toBeVisible();

    await page.goto("/browse");
    await page.getByRole("button", { name: "Archived", exact: true }).click();
    await page.getByTestId("channel-browser-search").fill(channelName);
    const row = page.getByTestId(`browse-channel-${slug(channelName)}`);
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: `Open #${channelName}` }).click();
    await expect(page.getByTestId("channel-archived-notice")).toBeVisible();

    await page.getByTestId("channel-title").click();
    await page.getByRole("tab", { name: "Actions" }).click();
    await page.getByTestId("channel-archive").click();
    await page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Unarchive channel", exact: true }) })
      .getByRole("button", { name: "Unarchive channel", exact: true }).click();
    await expect(page.getByTestId("composer-editor")).toBeVisible();
    await expect(page.getByTestId(`channel-row-${slug(channelName)}`)).toBeVisible();
  } finally {
    await requestAsToken(page, fixture.alice.token, `/channels/${channel.id}/archive`, {
      method: "POST",
      body: { archived: false },
    });
    await requestAsToken(page, fixture.alice.token, `/channels/${channel.id}`, { method: "DELETE" });
  }
});

test("finds archived channels in main search and channel filters", async ({ page }) => {
  const channelName = `archived-search-${fixture.suffix}`;
  const { channel } = await requestAsToken(page, fixture.alice.token, "/channels", {
    method: "POST",
    body: { name: channelName, type: "private" },
  });

  try {
    await requestAsToken(page, fixture.alice.token, `/channels/${channel.id}/messages`, {
      method: "POST",
      body: { body: "Preserved archive history" },
    });
    await requestAsToken(page, fixture.alice.token, `/channels/${channel.id}/archive`, {
      method: "POST",
      body: { archived: true },
    });

    await page.goto("/");
    const search = page.getByTestId("search-input");
    const result = page.getByTestId(`search-channel-${slug(channelName)}`);
    await search.fill(channelName);
    await expect(result).toContainText("Archived");
    await result.click();
    await expect(page.getByTestId("channel-archived-notice")).toBeVisible();
    await expect(page.getByTestId("composer-editor")).toHaveCount(0);
    await expect(page.getByTestId(`channel-row-${slug(channelName)}`)).toHaveCount(0);

    await search.fill(`in:${channelName}`);
    await expect(result).toContainText("Archived");
    await result.click();
    await expect(search).toHaveValue(`in:${channelName} `);
    await search.fill(`in:${channelName} Preserved archive history`);
    await search.press("Enter");
    await expect(page.getByTestId("search-result")).toContainText("Preserved archive history");
  } finally {
    await requestAsToken(page, fixture.alice.token, `/channels/${channel.id}/archive`, {
      method: "POST",
      body: { archived: false },
    });
    await requestAsToken(page, fixture.alice.token, `/channels/${channel.id}`, { method: "DELETE" });
  }
});

test("preserves composer drafts per channel", async ({ page }) => {
  await page.goto("/");
  const editor = page.getByTestId("composer-editor");
  const draft = `Draft for general ${fixture.suffix}`;
  await editor.fill(draft);

  await channelRow(page, fixture.projectChannel.name).click();
  await channelRow(page, "general").click();
  await expect(editor).toHaveText(draft);

  await page.reload();
  await expect(editor).toHaveText(draft);
  await expect(page.getByTestId("composer-send")).toBeEnabled();
  await page.getByTestId("composer-send-options").click();
  await expect(page.getByRole("button", { name: /Tomorrow/ })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Custom time…" })).toBeEnabled();
  await page.locator(".menu-overlay").click({ position: { x: 1, y: 1 } });

  const sent = `Sent once ${fixture.suffix}`;
  await editor.fill(sent);
  await page.getByTestId("composer-send").click();
  await expect(messageByText(page, sent)).toHaveCount(1);
});

test("supports direct workspace routes and browser history", async ({ page }) => {
  // ID URLs remain stable, while legacy name URLs continue to resolve.
  await page.goto(`/channels/${fixture.projectChannel.id}`);

  await expect(page.getByTestId("channel-title")).toContainText(fixture.projectChannel.name);
  await expect(page).toHaveURL(new RegExp(`/channels/${fixture.projectChannel.id}$`));
  await expectStaticRailSelection(page, "home");
  await page.setViewportSize({ width: 1600, height: 900 });
  await expectStaticRailSelection(page, "home");
  await page.setViewportSize({ width: 1280, height: 720 });

  await railItem(page, "activity").click();
  await expect(page).toHaveURL(/\/activity$/);
  await expect(railItem(page, "activity")).toHaveClass(/active/);
  await expectStaticRailSelection(page, "activity");
  await page.setViewportSize({ width: 1600, height: 900 });
  await expectStaticRailSelection(page, "activity");
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/channels/${fixture.projectChannel.id}$`));
  await expect(page.getByTestId("channel-title")).toContainText(fixture.projectChannel.name);

  await page.goto(`/dms/${fixture.bob.username}`);
  await expect(page).toHaveURL(new RegExp(`/dms/${fixture.bob.username}$`));
  await expect(page.getByTestId("channel-title")).toContainText(fixture.bob.displayName);
});

test("sign out clears the session and returns to login", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("#general", { exact: true })).toBeVisible();

  await page.getByTestId("rail-settings").click();
  await page.getByTestId("settings-logout").click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();

  await openLocalAuth(page);
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page.evaluate(() => localStorage.getItem("echo.token"))).resolves.toBeNull();
});

test("opens API reference from Settings", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("#general", { exact: true })).toBeVisible();

  await page.getByTestId("rail-settings").click();
  await expect(page.getByTestId("settings-page")).toBeVisible();
  await page.getByRole("button", { name: "API" }).click();
  await expect(page.getByTestId("api-reference-page")).toBeVisible();

  await expect(page.getByText(/REST API/i)).toBeVisible();
  const apiContent = page.locator(".settings-content-api");
  const apiInner = apiContent.locator(".api-inner");
  const contentBox = await apiContent.boundingBox();
  const innerBox = await apiInner.boundingBox();
  const contentPaddingLeft = await apiContent.evaluate((element) => parseFloat(getComputedStyle(element).paddingLeft));
  expect(Math.abs(innerBox.x - contentBox.x - contentPaddingLeft)).toBeLessThanOrEqual(1);
});

test("shows a translated profile error when saving settings fails", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("#general", { exact: true })).toBeVisible();
  await page.route("**/api/users/me", async (route) => {
    if (route.request().method() === "PATCH") {
      await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Profile update rejected" }) });
      return;
    }
    await route.continue();
  });

  await page.getByTestId("rail-settings").click();
  const settings = page.getByTestId("settings-page");
  await settings.getByTestId("settings-display-name").fill(`Changed ${fixture.suffix}`);
  await settings.locator(".settings-profile-section").getByRole("button", { name: "Save" }).click();

  const error = settings.locator(".settings-content > .error");
  await expect(error).toBeVisible();
  await expect(error).toContainText("Profile update rejected");
  await expect(error).not.toContainText("translateError is not defined");
});

test("ignores a non-array hidden-channel cache during startup", async ({ page }) => {
  await page.goto(`/channels/${encodeURIComponent(fixture.generalChannel.name)}`);
  await expect(page.getByTestId("channel-title")).toContainText(fixture.generalChannel.name);
  await page.evaluate(() => localStorage.setItem("echo.hiddenChannels", JSON.stringify({ corrupt: true })));
  await page.reload();
  await expect(page.getByTestId("channel-title")).toContainText(fixture.generalChannel.name);
});

test("contains a non-JSON channel response to its panel", async ({ page }) => {
  await page.route("**/api/channels/*/messages", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, contentType: "text/html", body: "temporarily unavailable" });
      return;
    }
    await route.continue();
  });
  await page.goto(`/channels/${encodeURIComponent(fixture.generalChannel.name)}`);
  await expect(page.getByTestId("channel-error")).toContainText("invalid response");
  await page.getByTestId("rail-settings").click();
  await expect(page.getByTestId("settings-page")).toBeVisible();
});

test("browses, filters, and joins public channels while private channels stay invite-only", async ({ page }) => {
  const suffix = Date.now();
  const publicPrefix = `zz-discoverable-${suffix}`;
  const publicName = `${publicPrefix}-a`;
  const privateName = `invite-only-${suffix}`;
  for (const name of [publicName, `${publicPrefix}-b`, `${publicPrefix}-c`]) {
    await requestAsToken(page, fixture.bob.token, "/channels", {
      method: "POST",
      body: { name, type: "public" },
    });
  }
  const privateChannel = await requestAsToken(page, fixture.bob.token, "/channels", {
    method: "POST",
    body: { name: privateName, type: "private" },
  });

  const privateJoin = await page.request.post(`/api/channels/${privateChannel.channel.id}/join`, {
    headers: { Authorization: `Bearer ${fixture.alice.token}` },
  });
  expect(privateJoin.status()).toBe(403);

  const firstPage = await requestAsToken(
    page,
    fixture.alice.token,
    `/channels?scope=all&catalog=1&q=${publicPrefix}&limit=2`
  );
  expect(firstPage.channels).toHaveLength(2);
  expect(firstPage.page.hasMore).toBe(true);
  expect(firstPage.channels.every((channel) => channel.members === undefined)).toBe(true);
  const secondPage = await requestAsToken(
    page,
    fixture.alice.token,
    `/channels?scope=all&catalog=1&q=${publicPrefix}&limit=2&cursor=${encodeURIComponent(firstPage.page.nextCursor)}`
  );
  expect(secondPage.channels).toHaveLength(1);
  expect(secondPage.page.hasMore).toBe(false);
  expect(new Set([...firstPage.channels, ...secondPage.channels].map((channel) => channel.id)).size).toBe(3);
  const legacyCatalog = await requestAsToken(page, fixture.alice.token, "/channels?scope=all");
  expect(Array.isArray(legacyCatalog.channels.find((channel) => channel.name === publicName)?.members)).toBe(true);

  await page.goto("/");
  await expect(page.getByTestId("channel-title")).toContainText("general");
  await openRailAction(page, "browse");

  await expect(page.getByTestId("channel-browser")).toBeVisible();
  const initialBrowserSearch = page.getByTestId("channel-browser-search");
  await initialBrowserSearch.fill(fixture.projectChannel.name);
  const initialProjectRow = page.getByTestId(`browse-channel-${fixture.projectChannel.name}`);
  await expect(initialProjectRow).toBeVisible();
  await initialProjectRow.locator(".channel-browser-open").click();
  await expect(page.getByTestId("channel-browser")).toBeHidden();
  await expect(page.getByText(`#${fixture.projectChannel.name}`, { exact: true }).first()).toBeVisible();

  await openRailAction(page, "browse");
  await expect(page.getByTestId("channel-browser")).toBeVisible();
  const browserSearch = page.getByTestId("channel-browser-search");
  await expect(browserSearch).toBeFocused();
  await browserSearch.fill(publicName);
  await expect.poll(() => browserSearch.evaluate((input) => getComputedStyle(input).boxShadow)).toBe("none");
  await page.getByTestId("channel-browser-search-clear").click();
  await expect(browserSearch).toBeFocused();
  await expect(browserSearch).toHaveValue("");
  await browserSearch.fill(publicName);
  const row = page.getByTestId(`browse-channel-${publicName}`);
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("No topic has been added yet.");
  await expect(row.getByRole("button", { name: `Join #${publicName}` })).toBeVisible();

  await row.getByRole("button", { name: `Join #${publicName}` }).click();
  await expect(row.getByRole("button", { name: `Open #${publicName}`, exact: true })).toBeVisible();

  await row.getByRole("button", { name: `Open #${publicName}`, exact: true }).click();
  await expect(page.getByTestId("channel-browser")).toBeHidden();
  await expect(page.getByTestId(`channel-row-${publicName}`)).toBeVisible();
  await expect(page.getByText(`#${publicName}`, { exact: true }).first()).toBeVisible();
});

test("keeps channel header actions inside the header when pinned panel is open", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1120, height: 760 });
  await page.goto("/");
  await page.getByText(fixture.projectChannel.name, { exact: true }).click();
  await expect(page.getByTestId("channel-topic")).toHaveCSS("text-align", "left");

  for (const testId of ["channel-search", "channel-more"]) {
    const action = page.getByTestId(testId);
    const buttonBox = await action.boundingBox();
    const iconBox = await action.locator("svg").boundingBox();
    expect(buttonBox).not.toBeNull();
    expect(iconBox).not.toBeNull();
    expect(iconBox.x + iconBox.width / 2).toBeCloseTo(buttonBox.x + buttonBox.width / 2, 0);
    expect(iconBox.y + iconBox.height / 2).toBeCloseTo(buttonBox.y + buttonBox.height / 2, 0);
  }

  const search = await page.getByTestId("channel-search").locator("svg").boundingBox();
  const members = await page.getByTestId("channel-members").locator("svg").boundingBox();
  expect(members.x - search.x - search.width).toBeLessThanOrEqual(16);
  const more = page.getByTestId("channel-more");
  await expect(more).toHaveAccessibleName("More channel actions");
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("channel-files")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("channel-files")).toBeHidden();
  await expect(more).toBeFocused();

  await page.getByTestId("channel-more").click();
  await page.getByTestId("channel-pinned").click();

  await expect(page.getByTestId("pinned-panel")).toBeVisible();
  const header = await page.getByTestId("channel-header").boundingBox();
  const pinnedHeader = await page.getByTestId("pinned-panel").locator(".panel-header").boundingBox();
  expect(pinnedHeader.y).toBe(header.y);
  expect(pinnedHeader.height).toBe(header.height);
  const lastRoutineAction = await page.getByTestId("channel-more").boundingBox();
  const bounds = {
    headerRight: header.x + header.width,
    lastActionRight: lastRoutineAction.x + lastRoutineAction.width,
    documentWidth: await page.evaluate(() => document.documentElement.scrollWidth),
    viewportWidth: await page.evaluate(() => window.innerWidth),
  };

  expect(bounds.lastActionRight).toBeLessThanOrEqual(bounds.headerRight + 1);
  expect(bounds.documentWidth).toBeLessThanOrEqual(bounds.viewportWidth + 1);

  await page.getByTestId("pinned-panel").getByRole("button", { name: "Close" }).click();
  await page.getByTestId("channel-members").click();
  await expect(page.getByTestId("members-panel")).toBeVisible();
  const membersHeader = await page.getByTestId("members-panel").locator(".members-panel-header").boundingBox();
  expect(membersHeader.y).toBe(header.y);
  expect(membersHeader.height).toBe(header.height);
  await page.getByTestId("members-panel").getByRole("button", { name: "Close members" }).click();

  await page.getByTestId("channel-more").click();
  await page.getByTestId("channel-files").click();
  await expect(page.getByTestId("files-panel")).toBeVisible();
  const filesHeader = await page.getByTestId("files-panel").locator(".panel-header").boundingBox();
  expect(filesHeader.y).toBe(header.y);
  expect(filesHeader.height).toBe(header.height);
});

test("aligns thread chrome with the conversation and labels replies clearly", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: `# ${fixture.projectChannel.name}` }).click();

  const root = messageById(page, fixture.messages.threadRoot.id);
  await root.hover();
  await page.getByTestId(/-actions$/).getByTitle("Reply in thread").click();

  const thread = page.getByTestId("thread-panel");
  await expect(thread).toBeVisible();
  await expect(thread.locator(".thread-channel")).toHaveText("#" + fixture.projectChannel.name);
  await expect(thread.getByTestId("composer-editor")).toHaveAttribute(
    "data-placeholder",
    "Reply to thread…"
  );
  await expect(thread.getByTestId("thread-reply-count")).toHaveText(/\d+ (?:reply|replies)/);

  const channelHeader = await page.getByTestId("channel-header").boundingBox();
  const threadHeader = await page.getByTestId("thread-header").boundingBox();
  const mainComposer = await page.getByTestId("composer").first().boundingBox();
  const threadComposer = await thread.getByTestId("composer").boundingBox();
  const offsets = {
    headerBottom: Math.abs(channelHeader.y + channelHeader.height - (threadHeader.y + threadHeader.height)),
    composerBottom: Math.abs(mainComposer.y + mainComposer.height - (threadComposer.y + threadComposer.height)),
  };

  expect(offsets.headerBottom).toBeLessThanOrEqual(1);
  expect(offsets.composerBottom).toBeLessThanOrEqual(1);
});

test("copies the raw markdown body from a message", async ({ page }) => {
  const { id, message } = await openFreshGeneralMessage(
    page,
    "copy-markdown",
    fixture.messages.formatted.body
  );

  await message.hover();
  const moreActions = page.getByTestId(`message-${id}-actions`).getByTitle("More message actions");
  await expect(moreActions).toBeVisible();
  await moreActions.click();
  await page.getByRole("menuitem", { name: "Copy message", exact: true }).click();

  await expect.poll(() => page.evaluate(() => window.__copiedText)).toBe(fixture.messages.formatted.body);
  await expect(page.getByRole("status")).toHaveText("Message copied");
  await page.waitForTimeout(2100);
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("copies a message permalink and reopens the same message", async ({ page }) => {
  const { id, message } = await openFreshGeneralMessage(
    page,
    "copy-message-link",
    `Copyable message link ${fixture.suffix}`
  );

  await message.hover();
  await page.getByTestId(`message-${id}-actions`).getByTitle("More message actions").click();
  await page.getByRole("menuitem", { name: "Copy message link" }).click();

  const copied = await page.evaluate(() => window.__copiedText);
  await expect(page.getByRole("status")).toHaveText("Message link copied");
  expect(copied).toContain(`/channels/${fixture.generalChannel.id}?message=${id}`);
  await page.goto(copied);
  await expect(messageById(page, id)).toBeInViewport();
  await expect(page).toHaveURL(new RegExp(`/channels/${fixture.generalChannel.id}\\?message=${id}`));
});

test("copies a thread reply permalink and reopens the reply in its thread", async ({ page }) => {
  await page.goto(`/channels/${fixture.projectChannel.name}`);
  const root = messageById(page, fixture.messages.threadRoot.id);
  await expect(root).toBeVisible();
  await root.hover();
  await page.getByTestId(`message-${fixture.messages.threadRoot.id}-actions`).getByTitle("Reply in thread").click();

  const thread = page.getByTestId("thread-panel");
  await expect(thread).toBeVisible();
  const reply = messageById(page, fixture.messages.threadReply.id);
  await expect(reply).toBeVisible();
  await reply.hover();
  await page.getByTestId(`message-${fixture.messages.threadReply.id}-actions`).getByTitle("More message actions").click();
  await page.getByRole("menuitem", { name: "Copy message link" }).click();

  const copied = await page.evaluate(() => window.__copiedText);
  expect(copied).toContain(
    `/channels/${fixture.projectChannel.id}?message=${fixture.messages.threadReply.id}&thread=${fixture.messages.threadRoot.id}`
  );
  await page.goto(copied);
  await expect(page.getByTestId("thread-panel")).toBeVisible();
  await expect(messageById(page, fixture.messages.threadReply.id)).toHaveClass(/flash/);
});

test("confirms copying a link from the inline link menu", async ({ page }) => {
  const { id, message } = await openFreshGeneralMessage(
    page,
    "copy-inline-link",
    `[Copyable inline link](https://example.com/echo-${fixture.suffix})`
  );

  await message.locator(".body a").click({ button: "right" });
  const linkMenu = page.getByTestId(`message-${id}-link-menu`);
  await expect(linkMenu).toBeVisible();
  await linkMenu.getByRole("menuitem", { name: "Copy link" }).click();

  await expect.poll(() => page.evaluate(() => window.__copiedText)).toBe(`https://example.com/echo-${fixture.suffix}`);
  await expect(page.getByRole("status")).toHaveText("Link copied");
});

test("quotes a message into the composer", async ({ page }) => {
  await page.goto(`/dms/${fixture.bob.username}`);
  const message = messageById(page, fixture.messages.dmMessage.id);
  await expect(message).toBeVisible();

  await message.hover();
  const moreActions = page.getByTestId(`message-${fixture.messages.dmMessage.id}-actions`).getByTitle("More message actions");
  await expect(moreActions).toBeVisible();
  await moreActions.click();
  const menu = page.getByRole("menu", { name: "Message actions" });
  await expect(menu.getByRole("menuitem", { name: "Quote message" })).toHaveCount(0);
  await page.locator(".menu-overlay").click({ position: { x: 1, y: 1 } });

  const quoteAction = page.getByTestId(`message-${fixture.messages.dmMessage.id}-actions`)
    .getByTestId(`message-${fixture.messages.dmMessage.id}-quote`);
  await expect(quoteAction).toBeVisible();
  await quoteAction.click();

  const editor = page.getByTestId("composer-editor");
  await expect(editor.locator("blockquote")).toContainText("Bob Builder said:");
  await expect(editor.locator("blockquote")).toContainText("Bob's DM hello");

  const reply = `How are you? ${fixture.suffix}`;
  await editor.type(reply);
  await page.getByTestId("composer-send").click();
  await expect(messageByText(page, reply)).toBeVisible();

  const { messages } = await requestAsToken(
    page,
    fixture.alice.token,
    `/channels/${fixture.dmChannel.id}/messages`
  );
  const sent = messages.find((message) => message.body.includes(reply));
  expect(sent?.body).toContain(`> Bob Builder said:`);
  expect(sent?.body).toContain("Bob's DM hello");
  expect(sent?.body).toContain(reply);
});

test("pastes Markdown into the ordinary composer as literal text", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("composer-editor")).toBeVisible();

  const marker = `Pasted heading ${Date.now()}`;
  const source = `# ${marker}`;

  await page.getByTestId("composer-editor").focus();
  await page.evaluate((text) => {
    const editor = document.querySelector('[data-testid="composer-editor"]');
    const data = new DataTransfer();
    data.setData("text/plain", text);
    editor.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: data,
      })
    );
  }, source);

  const editor = page.getByTestId("composer-editor");
  await expect(editor).toHaveText(source);
  await expect(editor.locator("h1, h2, h3")).toHaveCount(0);

  await page.getByTestId("composer-send").click();
  const message = messageByText(page, marker);
  await expect(message.locator(".body h1, .body h2, .body h3")).toHaveCount(0);
  await expect(message.locator(".body")).toHaveText(source);
  const { messages } = await requestAsToken(page, fixture.alice.token, `/channels/${fixture.generalChannel.id}/messages`);
  expect(messages.find((item) => item.body.includes(marker))?.body).toBe(`\\${source}`);
});

test("pastes multiple lines into the active code block", async ({ page }) => {
  await page.goto("/");
  const editor = page.getByTestId("composer-editor");
  await editor.click();
  await page.getByTestId("composer-formatting").click();
  await page.getByTitle("Code block").click();
  await page.keyboard.type("const first = 1;");
  await page.evaluate((text) => {
    const target = document.querySelector('[data-testid="composer-editor"]');
    const clipboard = new DataTransfer();
    clipboard.setData("text/plain", text);
    target.dispatchEvent(new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: clipboard,
    }));
  }, "\nconst second = 2;\nconst third = 3;");

  await expect(editor.locator("pre code")).toHaveText("const first = 1;\nconst second = 2;\nconst third = 3;");
  await expect(editor.locator(":scope > p")).toHaveCount(0);
});

test("typing a Markdown heading marker keeps it literal in the ordinary composer", async ({ page }) => {
  await page.goto("/");
  const marker = `Typed heading ${Date.now()}`;
  const editor = page.getByTestId("composer-editor");
  await editor.focus();
  await page.keyboard.type(`# ${marker}`);
  await expect(editor).toHaveText(`# ${marker}`);
  await expect(editor.locator("h1, h2, h3")).toHaveCount(0);

  await page.getByTestId("composer-send").click();
  const message = messageByText(page, marker);
  await expect(message.locator(".body h1, .body h2, .body h3")).toHaveCount(0);
  await expect(message.locator(".body")).toHaveText(`# ${marker}`);

  const { messages } = await requestAsToken(
    page,
    fixture.alice.token,
    `/channels/${fixture.generalChannel.id}/messages`
  );
  expect(messages.find((message) => message.body.includes(marker))?.body).toBe(`\\# ${marker}`);
});

test("pastes raw Markdown into a Markdown section and renders it when sent", async ({ page }) => {
  await page.goto("/");
  const marker = `Markdown section ${Date.now()}`;
  const source = `# ${marker}\n\n<name> and **bold** with <u>underline</u>`;
  await page.getByTestId("composer-formatting").click();
  await page.getByTestId("composer-markdown-section").click();
  const section = page.getByTestId("composer-editor").locator("pre[data-markdown-section]");
  await expect(section).toBeVisible();
  await page.evaluate((text) => {
    const editor = document.querySelector('[data-testid="composer-editor"]');
    const data = new DataTransfer();
    data.setData("text/plain", text);
    editor.dispatchEvent(new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: data,
    }));
  }, source);
  await expect(section).toHaveText(source);

  await page.getByTestId("composer-send").click();
  const message = messageByText(page, marker);
  await expect(message.locator(".body h1")).toHaveText(marker);
  await expect(message.locator(".body")).toContainText("<name> and bold with underline");
  await expect(message.locator(".body u")).toHaveText("underline");
  const { messages } = await requestAsToken(page, fixture.alice.token, `/channels/${fixture.generalChannel.id}/messages`);
  const savedBody = `~~~echo-markdown\n${source}\n~~~`;
  expect(messages.find((item) => item.body.includes(marker))?.body).toBe(savedBody);

  const messageId = (await message.getAttribute("data-testid")).replace("message-", "");
  await message.hover();
  await page.getByTestId(`message-${messageId}-actions`).getByTitle("More message actions").click();
  await page.getByTestId(`message-${messageId}-edit`).click();
  const editSection = page.getByTestId("composer-editor").locator("pre[data-markdown-section]");
  await expect(editSection).toHaveText(source);
  await page.getByTestId("composer-send").click();
  const updated = await requestAsToken(page, fixture.alice.token, `/channels/${fixture.generalChannel.id}/messages`);
  expect(updated.messages.find((item) => item.body.includes(marker))?.body).toBe(savedBody);
});

test("keeps pasted HTML-like text literal in the ordinary composer", async ({ page }) => {
  await page.goto("/");
  const marker = `Underline ${Date.now()}`;
  const source = `${marker}: <name> and <u>underlined</u>`;
  await page.getByTestId("composer-editor").focus();
  await page.evaluate((text) => {
    const editor = document.querySelector('[data-testid="composer-editor"]');
    const data = new DataTransfer();
    data.setData("text/plain", text);
    editor.dispatchEvent(new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: data,
    }));
  }, source);
  await expect(page.getByTestId("composer-editor")).toHaveText(source);
  await expect(page.getByTestId("composer-editor").locator("u")).toHaveCount(0);

  await page.getByTestId("composer-send").click();
  const message = messageByText(page, marker);
  await expect(message.locator(".body u")).toHaveCount(0);
  await expect(message.locator(".body")).toHaveText(source);
  const { messages } = await requestAsToken(page, fixture.alice.token, `/channels/${fixture.generalChannel.id}/messages`);
  expect(messages.find((item) => item.body.includes(marker))?.body).toBe(
    source.replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  );
});

test("copies literal angle-bracket text from the regular composer", async ({ page }) => {
  await page.goto("/");
  const editor = page.getByTestId("composer-editor");
  await editor.focus();
  await page.evaluate(() => {
    const editor = document.querySelector('[data-testid="composer-editor"]');
    const data = new DataTransfer();
    data.setData("text/plain", "<name>");
    editor.dispatchEvent(new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: data,
    }));
  });
  await expect(editor).toHaveText("<name>");
  await page.evaluate(() => {
    document.addEventListener("copy", (event) => {
      window.__composerCopyText = event.clipboardData?.getData("text/plain");
    }, { once: true });
  });
  await editor.selectText();
  await page.keyboard.press("ControlOrMeta+C");
  await expect.poll(() => page.evaluate(() => window.__composerCopyText)).toBe("<name>");
});

test("opens Echo message links in the current tab and external links in a new tab", async ({ page }) => {
  const echoMessage = await openFreshGeneralMessage(
    page,
    "echo-link-menu",
    `[Echo message](/channels/${fixture.generalChannel.id}?message=${fixture.messages.formatted.id})`
  );
  const echoOpenLink = echoMessage.message.locator(".body a");
  await expect(echoOpenLink).not.toHaveAttribute("target", "_blank");
  await echoOpenLink.click();
  await expect(page).toHaveURL(new RegExp(`/channels/${fixture.generalChannel.id}\\?message=${fixture.messages.formatted.id}`));

  const externalMessage = await openFreshGeneralMessage(
    page,
    "external-link-menu",
    "[External link](https://example.com/echo-external-link)"
  );
  const externalOpenLink = externalMessage.message.locator(".body a");
  await expect(externalOpenLink).toHaveAttribute("target", "_blank");
  const popupPromise = page.waitForEvent("popup");
  await externalOpenLink.click();
  const popup = await popupPromise;
  expect(popup).toBeTruthy();
});

test("resets the composer placeholder after deleting the draft", async ({ page }) => {
  await page.goto("/");
  await channelRow(page, "general").click();
  const editor = page.getByTestId("composer-editor");

  await expect(editor).toHaveAttribute("data-placeholder", "Message #general");
  await expect(editor.locator("p.is-editor-empty")).toHaveCount(1);
  await editor.fill("temporary draft");
  await editor.press("ControlOrMeta+A");
  await editor.press("Backspace");

  await expect(editor).toHaveText("");
  await expect(editor.locator("p.is-editor-empty")).toHaveCount(1);
});

test("clears message actions when leaving the message row but keeps them over the toolbar", async ({ page }) => {
  const { message } = await openFreshGeneralMessage(
    page,
    "message-actions",
    `Message actions ${fixture.suffix}`
  );

  await message.hover();
  const actions = page.getByTestId(/message-.*-actions/).first();
  await expect(actions).toBeVisible();

  const actionsBox = await actions.boundingBox();
  expect(actionsBox).not.toBeNull();
  await page.mouse.move(actionsBox.x + 8, actionsBox.y + 8);
  await expect(actions).toBeVisible();

  const messageBox = await message.boundingBox();
  const messagesBox = await page.getByTestId("messages").boundingBox();
  expect(messageBox).not.toBeNull();
  expect(messagesBox).not.toBeNull();
  await page.mouse.move(
    messagesBox.x + Math.min(8, messagesBox.width / 2),
    Math.min(messagesBox.y + messagesBox.height - 8, messageBox.y + messageBox.height + 24)
  );
  await expect(actions).toBeHidden();
});

test("keeps copy-and-paste message paragraphs flush with the composer", async ({ page }) => {
  const body = `Copy and paste ${fixture.suffix}`;
  const { message: source } = await openFreshGeneralMessage(page, "copy-paste", body);
  await source.hover();
  await page.getByTestId(/-actions$/).getByTitle("More message actions").click();
  await page.getByRole("menuitem", { name: "Copy message", exact: true }).click();

  const editor = page.getByTestId("composer-editor");
  await editor.focus();
  await page.evaluate(() => {
    const target = document.querySelector('[data-testid="composer-editor"]');
    const data = new DataTransfer();
    data.setData("text/plain", window.__copiedText || "");
    target.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: data,
      })
    );
  });

  await expect(editor.locator("p")).toHaveCount(1);
  await expect(editor).toContainText(body);
});

test("uses Enter for new list items and Shift+Enter for list line breaks", async ({ page }) => {
  await page.goto("/");

  const editor = page.getByTestId("composer-editor");
  await expect(editor).toBeVisible();

  await editor.click();
  await page.getByTestId("composer-formatting").click();
  await page.getByTitle("Bulleted list").click();
  await page.keyboard.type("List item one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("List item two");
  await page.keyboard.down("Shift");
  await page.keyboard.press("Enter");
  await page.keyboard.up("Shift");
  await page.keyboard.type("After list");

  const items = editor.locator("ul > li");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toHaveText("List item one");
  await expect(items.nth(1)).toHaveText("List item twoAfter list");
  await expect(items.nth(1).locator("br")).toHaveCount(1);
});

test("turns the current composer line into a list item", async ({ page }) => {
  await page.goto("/");

  const editor = page.getByTestId("composer-editor");
  await expect(editor).toBeVisible();

  await page.getByTestId("composer-formatting").click();
  for (const [title, listSelector] of [["Ordered list", "ol"], ["Bulleted list", "ul"]]) {
    await editor.fill("Regular text");
    await page.getByTitle(title).click();
    await expect(editor.locator(`:scope > ${listSelector} > li`)).toHaveCount(1);
    await expect(editor.locator(`:scope > ${listSelector} > li`)).toHaveText("Regular text");
    await page.keyboard.press("Enter");
    await page.keyboard.type("First item");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Second item");

    await expect(editor.locator(":scope > p")).toHaveCount(0);
    await expect(editor.locator(`:scope > ${listSelector} > li`)).toHaveCount(3);
    await expect(editor.locator(`:scope > ${listSelector} > li`).nth(0)).toHaveText("Regular text");
    await expect(editor.locator(`:scope > ${listSelector}`)).toContainText("First item");
    await expect(editor.locator(`:scope > ${listSelector}`)).toContainText("Second item");
  }
});

test("starts a list on the new line after a manual line break", async ({ page }) => {
  await page.goto("/");

  const editor = page.getByTestId("composer-editor");
  await expect(editor).toBeVisible();

  await page.getByTestId("composer-formatting").click();
  for (const [title, listSelector] of [["Ordered list", "ol"], ["Bulleted list", "ul"]]) {
    await editor.fill("Plain text");
    await editor.press("Shift+Enter");
    await page.getByTitle(title).click();
    await page.keyboard.type("List item");

    await expect(editor.locator(":scope > p")).toHaveText("Plain text");
    await expect(editor.locator(":scope > p br")).toHaveCount(0);
    await expect(editor.locator(":scope > p")).toHaveCount(1);
    await expect(editor.locator(`:scope > ${listSelector} > li`)).toHaveText("List item");
  }
});

test("converts ordered and bullet shortcuts on the first and later composer lines", async ({ page }) => {
  await page.goto("/");

  const editor = page.getByTestId("composer-editor");
  await expect(editor).toBeVisible();

  for (const [marker, listSelector] of [["1.", "ol"], ["*", "ul"]]) {
    for (const laterLine of [false, true]) {
      await editor.fill(laterLine ? "Prior line" : "");
      if (laterLine) await editor.press("Shift+Enter");
      await page.keyboard.type(marker);
      await page.keyboard.press("Enter");

      await expect(editor.locator(`:scope > ${listSelector} > li`)).toHaveCount(1);
      if (laterLine) {
        await expect(editor.locator(":scope > p")).toHaveText("Prior line");
        await expect(editor.locator(":scope > p br")).toHaveCount(0);
      } else {
        await expect(editor.locator(":scope > p")).toHaveCount(0);
      }
      await editor.press("ControlOrMeta+A");
      await editor.press("Backspace");
    }
  }
});

test("converts typed list markers on the first and later composer lines", async ({ page }) => {
  await page.goto("/");

  const editor = page.getByTestId("composer-editor");
  await expect(editor).toBeVisible();

  for (const [marker, listSelector] of [["1.", "ol"], ["*", "ul"]]) {
    for (const laterLine of [false, true]) {
      await editor.fill(laterLine ? "Prior line" : "");
      if (laterLine) await editor.press("Shift+Enter");
      await page.keyboard.type(`${marker} `);

      await expect(editor.locator(`:scope > ${listSelector} > li`)).toHaveCount(1);
      if (laterLine) {
        await expect(editor.locator(":scope > p")).toHaveText("Prior line");
        await expect(editor.locator(":scope > p br")).toHaveCount(0);
      } else {
        await expect(editor.locator(":scope > p")).toHaveCount(0);
      }
      await editor.press("ControlOrMeta+A");
      await editor.press("Backspace");
    }
  }
});

test("uses Shift+Enter for code newlines and Enter to exit the block", async ({ page }) => {
  await page.goto("/");

  const editor = page.getByTestId("composer-editor");
  await expect(editor).toBeVisible();

  await editor.click();
  await page.getByTestId("composer-formatting").click();
  await page.getByTitle("Code block").click();
  await page.keyboard.type("const value = 1;");
  await page.keyboard.down("Shift");
  await page.keyboard.press("Enter");
  await page.keyboard.up("Shift");
  await page.keyboard.type("console.log(value);");
  await page.keyboard.press("Enter");
  await page.keyboard.type("After code");

  await expect(editor.locator("pre code")).toContainText("const value = 1;");
  await expect(editor.locator("pre code")).toContainText("console.log(value);");
  await expect(editor.locator("p").filter({ hasText: "After code" })).toHaveText("After code");
});

test("thread formatting starts hidden and persists independently of channel formatting", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await channelRow(page, fixture.projectChannel.name).click();
  const channelToggle = page.getByTestId("composer-formatting").first();
  const thread = page.getByTestId("thread-panel");
  const threadToggle = thread.getByTestId("composer-formatting");
  async function openThread() {
    await messageById(page, fixture.messages.threadRoot.id).hover();
    await page.getByTestId(/-actions$/).getByTitle("Reply in thread").click();
    await expect(thread).toBeVisible();
  }

  await channelToggle.click();
  await expect(channelToggle).toHaveAttribute("aria-expanded", "true");
  await openThread();
  await expect(threadToggle).toHaveAttribute("aria-expanded", "false");
  await threadToggle.click();
  await expect(thread.getByTestId("composer-bold")).toBeVisible();
  await channelToggle.click();
  await expect(threadToggle).toHaveAttribute("aria-expanded", "true");
  // Let the thread write last, then remount both composers.
  await threadToggle.click();
  await threadToggle.click();
  await thread.getByTestId("thread-close").click();
  await page.reload();
  await expect(channelToggle).toHaveAttribute("aria-expanded", "false");
  await openThread();
  await expect(threadToggle).toHaveAttribute("aria-expanded", "true");
});

test("updates composer formatting buttons immediately", async ({ page }) => {
  await page.goto("/");

  const editor = page.getByTestId("composer-editor");
  await editor.click();

  const toggle = page.getByTestId("composer-formatting");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await editor.click();
  for (const testId of ["composer-bold", "composer-italic", "composer-strikethrough", "composer-blockquote", "composer-code", "composer-code-block"]) {
    const button = page.getByTestId(testId);
    await button.click();
    await expect(button).toHaveClass(/active/);
    await button.click();
    await expect(button).not.toHaveClass(/active/);
  }
});

test("uses an empty quoted line to exit a blockquote", async ({ page }) => {
  await page.goto("/");

  const editor = page.getByTestId("composer-editor");
  await editor.click();
  await page.getByTestId("composer-formatting").click();
  await page.getByTitle("Blockquote").click();
  await page.keyboard.type("Quoted text");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("After quote");

  await expect(editor.locator("blockquote")).toHaveText("Quoted text");
  await expect(editor.locator(":scope > p").filter({ hasText: "After quote" })).toHaveText("After quote");
});

test("sends multiple messages from the same composer", async ({ page }) => {
  await page.goto(`/channels/${encodeURIComponent(fixture.generalChannel.name)}`);
  await expect(page.getByTestId("channel-title")).toContainText(fixture.generalChannel.name);

  const composer = page.getByTestId("composer-editor");
  await expect(composer).toBeVisible();

  const first = `Multi-send regression 1 ${Date.now()}`;
  const second = `Multi-send regression 2 ${Date.now()}`;

  await composer.fill(first);
  await composer.press("Enter");
  await expect(page.locator(".message").filter({ hasText: first })).toBeVisible({ timeout: 10_000 });

  await composer.fill(second);
  await composer.press("Enter");
  await expect(page.locator(".message").filter({ hasText: second })).toBeVisible({ timeout: 10_000 });
});

test("shows activity items and marks activity as read after opening its message", async ({ page }) => {
  const markedRead = page.waitForResponse(
    (res) => res.url().includes("/api/activity/read") && res.request().method() === "POST"
  );

  await page.goto("/activity");
  const created = await requestAsToken(page, fixture.bob.token, "/messages/upsert", {
    method: "POST",
    body: {
      channelId: fixture.generalChannel.id,
      body: `Activity ping ${Date.now()} @${fixture.alice.username}`,
      externalKey: `activity-${Date.now()}`,
    },
  });
  const activityRail = railItem(page, "activity");
  await expect(activityRail).toBeVisible();
  await activityRail.click();
  await expect(page).toHaveURL(/\/activity(?:$|\?)/);

  await expect(page.getByTestId("activity-header")).toContainText("Activity", { timeout: 15_000 });
  const activityItem = page.getByTestId("activity-item").filter({ hasText: "Activity ping" }).first();
  await expect(activityItem).toBeVisible();
  await expect(activityItem).toHaveClass(/unread/);
  await activityItem.click();
  await expect(page.getByTestId(`message-${created.message.id}`)).toBeInViewport();
  await markedRead;
});

test("opens the exact message from Activity", async ({ page }) => {
  await page.goto("/");
  await page.evaluate((userId) => {
    localStorage.setItem(`echo.loc.${userId}`, JSON.stringify({ view: "activity", convId: null, convType: null }));
  }, fixture.alice.id);
  await page.reload();

  await expect(page.getByTestId("activity-header")).toBeVisible();
  const visibleMentionBody = fixture.messages.mention.body.replace(
    `@${fixture.alice.username}`,
    `@${fixture.alice.displayName}`
  );
  const mentionText = page.getByText(visibleMentionBody, { exact: false }).first();
  await expect(mentionText).toBeVisible();
  await mentionText.click();

  await expect(page.getByTestId("channel-title")).toContainText("general");
  await expect(messageById(page, fixture.messages.mention.id)).toBeVisible();
});

test("opens a public-channel mention even when the user is not in the channel", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("#general", { exact: true })).toBeVisible();

  const stamp = Date.now();
  const channelName = `public-activity-${stamp}`;
  const publicChannel = await requestAsToken(page, fixture.bob.token, "/channels", {
    method: "POST",
    body: { name: channelName, type: "public" },
  });
  const mentionBody = `Public activity mention ${stamp} @${fixture.alice.username}`;
  const visibleMentionBody = mentionBody.replace(
    `@${fixture.alice.username}`,
    `@${fixture.alice.displayName}`
  );
  const mention = await requestAsToken(page, fixture.bob.token, "/messages/upsert", {
    method: "POST",
    body: {
      channelId: publicChannel.channel.id,
      body: mentionBody,
      externalKey: `public-activity-mention-${stamp}`,
    },
  });

  await railItem(page, "activity").click();
  const activityEntry = page.getByText(visibleMentionBody, { exact: false }).first();
  await expect(activityEntry).toBeVisible();
  await activityEntry.click();

  await expect(page.getByTestId("channel-title")).toContainText(channelName);
  await expect(page.getByText(`You're previewing #${channelName}`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Join channel" })).toBeVisible();
  await expect(messageById(page, mention.message.id)).toBeInViewport();
});

test("opens a thread activity item at the exact reply", async ({ page }) => {
  const stamp = Date.now();
  const threadMentionText = `Thread mention ${stamp}`;
  const reply = await requestAsToken(page, fixture.bob.token, "/messages/upsert", {
    method: "POST",
    body: {
      channelId: fixture.projectChannel.id,
      parentId: fixture.messages.threadRoot.id,
      body: `${threadMentionText} @${fixture.alice.username}`,
      externalKey: `thread-mention-${stamp}`,
    },
  });

  await page.goto("/");
  await page.evaluate((userId) => {
    localStorage.setItem(`echo.loc.${userId}`, JSON.stringify({ view: "activity", convId: null, convType: null }));
  }, fixture.alice.id);
  await page.reload();

  await expect(page.getByTestId("activity-header")).toBeVisible();
  const activityItem = page.getByText(threadMentionText, { exact: false }).first();
  await expect(activityItem).toBeVisible();
  await activityItem.click();

  await expect(page.getByTestId("thread-panel")).toBeVisible();
  await expect(messageById(page, reply.message.id)).toBeInViewport();
});

test("shows saved messages and removes one from saved", async ({ page }) => {
  const unsave = page.waitForResponse(
    (res) => res.url().includes("/api/saved/") && res.request().method() === "POST"
  );

  await page.goto("/");
  const savedBefore = await requestAsToken(page, fixture.alice.token, "/saved");
  if ((savedBefore.items || []).some((item) => item.id === fixture.messages.searchHit.id)) {
    await requestAsToken(page, fixture.alice.token, `/saved/${fixture.messages.searchHit.id}`, {
      method: "POST",
    });
  }
  await requestAsToken(page, fixture.alice.token, `/saved/${fixture.messages.searchHit.id}`, {
    method: "POST",
  });
  await page.evaluate((userId) => {
    localStorage.setItem(`echo.loc.${userId}`, JSON.stringify({ view: "saved", convId: null, convType: null }));
  }, fixture.alice.id);
  await page.reload();

  await expect(page.getByTestId("saved-header")).toBeVisible();
  const savedItem = page.getByTestId("saved-item").filter({ hasText: fixture.messages.searchHit.body });
  await expect(savedItem).toBeVisible();
  await savedItem.click();
  await expect(page.getByTestId("channel-title")).toContainText("general");
  await expect(messageById(page, fixture.messages.searchHit.id)).toBeInViewport();
  await page.goBack();
  await expect(page.getByTestId("saved-header")).toBeVisible();

  await page.getByTestId("saved-item").filter({ hasText: fixture.messages.searchHit.body }).locator('[data-testid^="saved-remove-"]').click();

  await expect(savedItem).toHaveCount(0);
  await unsave;
});

test("opens a profile from an @mention in a message", async ({ page }) => {
  const { message: mention } = await openFreshGeneralMessage(
    page,
    "profile-mention",
    `Profile mention @${fixture.alice.username}`
  );

  await mention.locator(".mention--me").click();

  await expect(page.getByTestId("profile-modal")).toBeVisible();
  await expect(page.getByTestId("profile-modal")).toContainText(fixture.alice.displayName);
  await expect(page.getByTestId("profile-modal")).toContainText(`@${fixture.alice.username}`);
  await expect(page.getByTestId("profile-modal")).toContainText("Birthday");
  await expect(page.getByTestId("profile-modal")).toContainText("May 24");
  await expect(page.getByTestId("profile-modal")).toContainText(/Time at organization[\s\S]*(?:years|year)/);
  await expect(page.getByTestId("profile-modal")).toContainText(/Age \d+/);
});

test("marks users whose birthday is today in messages and their profile", async ({ page }) => {
  const today = new Date();
  const monthDay = (date: Date) => String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  await requestAsToken(page, fixture.alice.token, "/users/me", {
    method: "PATCH",
    body: { birthday: monthDay(tomorrow), birthYear: 2000 },
  });
  await requestAsToken(page, fixture.bob.token, "/users/me", {
    method: "PATCH",
    body: { birthday: monthDay(today), birthYear: 2000 },
  });

  const aliceMessage = await requestAsToken(page, fixture.alice.token, "/messages/upsert", {
    method: "POST",
    body: {
      channelId: fixture.generalChannel.id,
      body: "Non-birthday status check " + fixture.suffix,
      externalKey: "non-birthday-status-" + fixture.suffix,
    },
  });
  const bobMessage = await requestAsToken(page, fixture.bob.token, "/messages/upsert", {
    method: "POST",
    body: {
      channelId: fixture.generalChannel.id,
      body: "Birthday status check " + fixture.suffix,
      externalKey: "birthday-status-" + fixture.suffix,
    },
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/channels/general");
  const bobDmRow = dmRow(page, fixture.bob.displayName);
  await expect(bobDmRow.getByTestId("birthday-status")).toContainText("Birthday today");
  await expect(bobDmRow.locator(".avatar-wrap").getByTestId("birthday-status")).toHaveCount(0);
  const bobRow = messageById(page, bobMessage.message.id);
  await expect(bobRow.getByTestId("birthday-status")).toContainText("Birthday today");
  await expect(messageById(page, aliceMessage.message.id).getByTestId("birthday-status")).toHaveCount(0);

  await bobRow.locator(".author-btn").click();
  const profile = page.getByTestId("profile-modal");
  await expect(profile.getByTestId("birthday-status")).toContainText("Birthday today");
  await expect(profile.getByTestId("profile-facts")).toContainText("Birthday");
  await expect(profile.getByTestId("profile-facts")).toContainText("Age " + (today.getFullYear() - 2000));
  await profile.getByTestId("profile-close").click();

  await page.getByTestId("rail-dms").click();
  await dmRow(page, fixture.bob.displayName).locator(".dm-open").click();
  await expect(page.getByTestId("channel-header").getByTestId("birthday-status")).toContainText("Birthday today");

  const search = page.getByTestId("search-input");
  await search.fill(fixture.bob.username);
  const searchResult = page.getByTestId("search-user-" + slug(fixture.bob.username));
  await expect(searchResult).toBeVisible();
  await expect(searchResult.getByTestId("birthday-status")).toContainText("Birthday today");
});

test("localizes profile presence and message action in Hebrew", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("echo.language", "he"));
  await page.goto("/");
  await dmRow(page, fixture.bob.displayName).locator(".dm-open").click();
  await page.getByTestId("channel-title").click();

  const profile = page.getByTestId("profile-modal");
  await expect(profile).toBeVisible();
  await expect(profile.getByTestId("profile-presence")).toContainText(/אונליין|אופליין/);
  await expect(profile.getByTestId("profile-message")).toHaveText("שליחת הודעה");
});

test("opens a DM at the latest message when there is no unread history", async ({ page }) => {
  const selfDm = await requestAsToken(page, fixture.alice.token, "/dms", {
    method: "POST",
    body: { userId: fixture.alice.id },
  });
  const selfChannelId = selfDm.channel.id;

  for (let i = 0; i < 6; i += 1) {
    await requestAsToken(page, fixture.alice.token, "/messages/upsert", {
      method: "POST",
      body: {
        channelId: selfChannelId,
        body: `DM scroll seed ${i} ${Date.now()}`,
        externalKey: `dm-scroll-${i}-${Date.now()}`,
      },
    });
  }
  await requestAsToken(page, fixture.alice.token, `/channels/${selfChannelId}/read`, {
    method: "POST",
  });

  await page.goto("/");
  await page.getByRole("button", { name: "DMs" }).click();
  await page.getByTestId("dm-self-open").click();

  const scroller = page.getByTestId("messages");
  await expect.poll(async () => {
    return scroller.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
  }).toBeLessThanOrEqual(2);
});

test("opens unread DMs at the new divider instead of restoring the old position", async ({ page }) => {
  for (let i = 0; i < 24; i += 1) {
    await requestAsToken(page, fixture.bob.token, "/messages/upsert", {
      method: "POST",
      body: {
        channelId: fixture.dmChannel.id,
        body: `DM restore seed ${i} ${Date.now()}`,
        externalKey: `dm-restore-${i}-${Date.now()}`,
      },
    });
  }

  await page.goto("/");
  await page.getByRole("button", { name: "DMs" }).click();
  await expect(dmRow(page, fixture.bob.displayName)).toBeVisible();
  await dmRow(page, fixture.bob.displayName).locator(".dm-open").click();

  const scroller = page.getByTestId("messages");
  await expect(scroller).toBeVisible();
  await expect.poll(async () => scroller.evaluate((el) => Math.max(0, el.scrollHeight - el.clientHeight))).toBeGreaterThan(180);
  await scroller.evaluate((el) => {
    el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - 180);
    el.dispatchEvent(new Event("scroll", { bubbles: true }));
  });
  await railItem(page, "home").click();
  await channelRow(page, "general").click();
  await requestAsToken(page, fixture.bob.token, "/messages/upsert", {
    method: "POST",
    body: {
      channelId: fixture.dmChannel.id,
      body: `DM unread restore ${Date.now()}`,
      externalKey: `dm-unread-restore-${Date.now()}`,
    },
  });

  await page.getByRole("button", { name: "DMs" }).click();
  await expect(dmRow(page, fixture.bob.displayName)).toBeVisible();
  await dmRow(page, fixture.bob.displayName).locator(".dm-open").click();

  await expect(page.locator(".new-divider")).toBeVisible();
  await expect.poll(async () => {
    return scroller.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
  }).toBeGreaterThan(0);
});

test("searches messages with filters and displays results", async ({ page }) => {
  let requestedUrl = "";
  page.on("request", (request) => {
    if (request.url().includes("/api/search/messages")) requestedUrl = request.url();
  });

  await page.goto("/");
  await expect(page.getByTestId("channel-title")).toContainText("general");
  const searchInput = page.getByTestId("search-input");
  await searchInput.fill(`Welcome in:general from:@${fixture.alice.username} has:link`);
  // Put the caret outside the filter token so Enter submits the complete
  // query instead of selecting an autocomplete suggestion.
  await searchInput.press("Home");
  await searchInput.press("Enter");

  await expect(page).toHaveURL(/\/search\?/);
  await expect(page.getByTestId("search-results-header")).toBeVisible();
  await expect(page.locator(".search-chip-from")).toContainText(`@${fixture.alice.username}`);
  await expect(page.getByText("in: #general")).toBeVisible();
  await expect(page.getByText("has: link")).toBeVisible();
  await expect(page.getByTestId("search-result")).toContainText(fixture.messages.searchHit.body);
  await expect(page.getByTestId("search-result").locator("mark")).toContainText("Welcome");
  await expect.poll(() => decodeURIComponent(requestedUrl)).toContain(
    `q=Welcome in:general from:@${fixture.alice.username} has:link`
  );
});

test("navigates grouped search results with the keyboard", async ({ page }) => {
  const uniqueSearchToken = fixture.messages.searchHit.body.match(/only-token-[^ ]+/)?.[0];
  expect(uniqueSearchToken).toBeTruthy();
  await page.goto(`/search?q=${encodeURIComponent(`${uniqueSearchToken} in:${fixture.generalChannel.name}`)}`);

  const pane = page.getByTestId("search-results-pane");
  await expect(pane).toBeFocused();
  await expect(page.getByTestId("search-result").filter({ hasText: fixture.messages.searchHit.body })).toHaveCount(1);
  const result = page.getByTestId("search-result").filter({ hasText: fixture.messages.searchHit.body });
  await expect(result).toHaveClass(/active/);

  await pane.press("Enter");
  await expect(messageById(page, fixture.messages.searchHit.id)).toBeVisible();
});

test("clicking a search result jumps to and highlights that exact message", async ({ page }) => {
  const token = fixture.messages.searchHit.body.match(/only-token-[^ ]+/)?.[0];
  expect(token).toBeTruthy();
  await page.goto(`/search?q=${encodeURIComponent(`${token} in:${fixture.generalChannel.name}`)}`);

  const result = page.getByTestId("search-result").filter({ hasText: fixture.messages.searchHit.body });
  await expect(result).toBeVisible();
  await result.click();

  await expect(page).toHaveURL(new RegExp(`/channels/${fixture.generalChannel.id}\\?message=${fixture.messages.searchHit.id}`));
  await expect(messageById(page, fixture.messages.searchHit.id)).toHaveClass(/flash/);
});

for (const layout of ["desktop", "mobile"]) {
  for (const conversation of ["channel", "dm"]) {
    test(`${layout} ${conversation} thread search reveals the matching reply and survives reload`, async ({ page }) => {
      if (layout === "mobile") await page.setViewportSize({ width: 390, height: 844 });
      const channelId = conversation === "channel" ? fixture.projectChannel.id : fixture.dmChannel.id;
      const token = `thread-search-${layout}-${conversation}-${fixture.suffix}`;
      const { message: root } = await requestAsToken(page, fixture.alice.token, "/messages/upsert", {
        method: "POST",
        body: { channelId, body: "Search regression thread root" },
      });
      const { message: reply } = await requestAsToken(page, fixture.bob.token, "/messages/upsert", {
        method: "POST",
        body: { channelId, parentId: root.id, body: token },
      });

      await page.goto(`/search?q=${encodeURIComponent(token)}`);
      const result = page.getByTestId("search-result").filter({ hasText: token });
      await expect(result).toContainText("in thread");
      await result.click();

      const thread = page.getByTestId("thread-panel");
      const matchingReply = thread.getByTestId(`message-${reply.id}`);
      await expect(thread).toBeVisible();
      await expect(matchingReply).toBeInViewport();
      await expect(matchingReply).toHaveClass(/flash/);
      await expect(page).toHaveURL((url) =>
        url.searchParams.get("message") === reply.id && url.searchParams.get("thread") === root.id
      );

      await page.reload();
      await expect(thread).toBeVisible();
      await expect(matchingReply).toBeInViewport();
      await expect(matchingReply).toHaveClass(/flash/);
    });
  }
}

test("fits Settings categories and default panels on a laptop screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");
  const settings = page.getByTestId("rail-settings");
  await expect(page.locator(".workspace-search-help + .workspace-search-settings")).toBeVisible();
  await settings.click();
  const categories = page.locator(".settings-nav-list");
  await expect(categories).toBeVisible();
  const fits = (element: HTMLElement) => element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth;
  expect(await categories.evaluate(fits)).toBe(true);
  for (const tab of await categories.getByRole("button").all()) {
    await tab.click();
    await expect(tab).toHaveAttribute("aria-current", "page");
    await expect.poll(() => page.locator(".settings-content").evaluate(fits), { message: await tab.innerText() }).toBe(true);
  }
});
