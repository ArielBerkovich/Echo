const path = require("node:path");
const { createHash, randomBytes } = require("node:crypto");
const { _electron: electron, chromium, expect, test } = require("@playwright/test");

const base = process.env.ECHO_URL;
const electronDir = path.resolve(__dirname, "..");
const desktopHeader = { "X-Echo-App-Channels": "1" };

async function api(request, token, endpoint, { method = "GET", data, desktop = true } = {}) {
  return request.fetch(new URL("/api" + endpoint, base).href, {
    method,
    data,
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(desktop ? desktopHeader : {}),
    },
  });
}

async function register(request, username) {
  const result = await api(request, null, "/auth/register", {
    method: "POST",
    data: {
      username, password: "Password1", firstName: "App", lastName: "Tester",
      birthdayDate: "1990-01-01", organizationStartDate: "2020-01-01",
    },
  });
  expect(result.ok(), await result.text()).toBeTruthy();
  const account = await result.json();
  await api(request, account.token, "/users/me/onboarded", { method: "POST" });
  return account;
}

async function nativeState(app) {
  return app.evaluate(async ({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL().startsWith("file:"));
    const view = window?.contentView.children.find(child => child.webContents && child.webContents !== window.webContents);
    if (!view) return null;
    const contents = view.webContents;
    return {
      url: contents.getURL(),
      visible: view.getVisible(),
      bounds: view.getBounds(),
      title: contents.getTitle(),
      history: contents.navigationHistory.getAllEntries().map(entry => entry.url),
      canGoBack: contents.navigationHistory.canGoBack(),
      preferences: Object.fromEntries(["nodeIntegration", "contextIsolation", "sandbox", "webSecurity"].map(key => [key, contents.getLastWebPreferences()[key]])),
      isolated: await contents.executeJavaScript("typeof window.echoDesktopApps === 'undefined' && typeof window.require === 'undefined'").catch(() => false),
    };
  });
}

test("desktop app channels render top-level HTTPS content, enforce membership, and stay hidden on the web", async ({ request }, testInfo) => {
  test.skip(!base, "Set ECHO_URL to an isolated Echo workspace");
  const setup = await (await api(request, null, "/auth/setup-status")).json();
  if (setup.needsSetup) await register(request, "admin");
  const suffix = randomBytes(4).toString("hex");
  const owner = await register(request, "app.testerowner" + suffix);
  const member = await register(request, "app.testermember" + suffix);
  const name = "app-public-" + suffix;
  const privateName = "app-private-" + suffix;
  const website = "https://echo-app-test.invalid/";
  const executablePath = process.env.ECHO_ELECTRON_EXECUTABLE;
  const app = await electron.launch({
    ...(executablePath ? { executablePath: path.resolve(executablePath) } : {}),
    args: [...(executablePath ? [] : [electronDir]), "--user-data-dir=" + testInfo.outputPath("desktop-data")],
    cwd: electronDir,
    env: { ...process.env, ELECTRON_START_URL: "", ECHO_BACKEND_URL: base, ECHO_DISABLE_AUTO_UPDATE: "1" },
  });
  let browser;
  const created = [];
  try {
    const page = await app.firstWindow();
    await page.waitForURL(url => url.protocol === "file:");
    // Simulate a site that explicitly forbids framing. Electron loads the
    // response as its own top-level document, so its policy remains intact.
    const partition = "persist:echo-apps-" + createHash("sha256").update(JSON.stringify([base, owner.user.id])).digest("hex");
    await app.evaluate(({ session }, partition) => {
      session.fromPartition(partition).protocol.handle("https", request => {
        const second = new URL(request.url).pathname === "/second";
        return new Response(
          second ? "<title>Second page</title><h1>Second page</h1>" :
            '<title>App sample</title><h1>App sample</h1><a href="/second">Navigate</a>',
          { headers: { "Content-Type": "text/html", "X-Frame-Options": "DENY", "Content-Security-Policy": "frame-ancestors 'none'" } },
        );
      });
    }, partition);
    const localSignIn = page.getByRole("button", { name: "Sign in with username and password" });
    const username = page.getByRole("textbox", { name: "Username" });
    await expect(localSignIn.or(username)).toBeVisible();
    if (await localSignIn.isVisible()) await localSignIn.click();
    await username.fill(owner.user.username);
    await page.getByRole("textbox", { name: "Password" }).fill("Password1");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByTestId("rail-logout")).toBeVisible();
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.unmaximize();
      window.setSize(960, 640);
      window.webContents.setZoomFactor(1.25);
    });
    await page.getByTestId("create-channel").click();
    await page.getByTestId("create-channel-name").fill(name);
    await page.getByTestId("create-channel-readonly-toggle").locator("..").click();
    await page.getByTestId("create-channel-app-toggle").locator("..").click();
    await expect(page.getByTestId("create-channel-readonly-toggle")).toBeDisabled();
    await page.getByTestId("create-channel-app-url").fill(website);
    await expect(page.getByTestId("create-channel-app-url")).toBeInViewport();
    await expect(page.getByTestId("create-channel-submit")).toBeInViewport();
    await expect(page.getByTestId("create-channel-cancel")).toBeInViewport();
    const layout = await page.evaluate(() => {
      const modal = document.querySelector(".create-channel-modal");
      const fields = document.querySelector(".create-channel-fields");
      const actions = document.querySelector(".create-channel-modal .modal-actions");
      return {
        viewportHeight: innerHeight,
        modalTop: modal.getBoundingClientRect().top,
        modalBottom: modal.getBoundingClientRect().bottom,
        actionTop: actions.getBoundingClientRect().top,
        actionBottom: actions.getBoundingClientRect().bottom,
        fieldsWidth: fields.clientWidth,
        fieldsScrollWidth: fields.scrollWidth,
        urlBottom: document.querySelector("[data-testid=create-channel-app-url]").getBoundingClientRect().bottom,
        fieldsBottom: fields.getBoundingClientRect().bottom,
      };
    });
    expect(layout.modalTop).toBeGreaterThanOrEqual(0);
    expect(layout.modalBottom).toBeLessThanOrEqual(layout.viewportHeight + 1);
    expect(layout.actionTop).toBeGreaterThanOrEqual(0);
    expect(layout.actionBottom).toBeLessThanOrEqual(layout.viewportHeight + 1);
    const screenshot = await app.evaluate(async ({ BrowserWindow }) => {
      const image = await BrowserWindow.getAllWindows()[0].webContents.capturePage();
      return image.toPNG().toString("base64");
    });
    require("node:fs").writeFileSync(testInfo.outputPath("create-app-channel-small-window.png"), Buffer.from(screenshot, "base64"));
    expect(layout.fieldsScrollWidth).toBeLessThanOrEqual(layout.fieldsWidth + 1);
    expect(layout.urlBottom).toBeLessThanOrEqual(layout.fieldsBottom + 1);
    await page.getByTestId("create-channel-submit").click();
    await expect(page.getByTestId("app-channel-view")).toBeVisible();
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.webContents.setZoomFactor(1);
      window.setSize(1280, 800);
    });
    const publicChannel = await (await api(request, owner.token, "/channels/by-name/" + name)).json();
    created.push(publicChannel.channel.id);
    expect(publicChannel.channel.appUrl).toBe(website);
    expect(publicChannel.channel.readOnly).toBe(false);
    const star = page.getByTestId("channel-starred-toggle");
    const starredRow = page.getByTestId("starred-channel-row-" + name);
    const savedStars = async () => (await (await api(request, owner.token, "/users/vips")).json()).channelIds;
    await expect(star).toHaveAttribute("aria-pressed", "false");
    await star.click();
    await expect(starredRow).toBeVisible();
    await expect.poll(savedStars).toContain(publicChannel.channel.id);
    await star.click();
    await expect(starredRow).toHaveCount(0);
    await expect.poll(savedStars).not.toContain(publicChannel.channel.id);
    await expect.poll(() => nativeState(app)).toMatchObject({
      title: "App sample", visible: true, isolated: true,
      preferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
    });
    await expect(page.getByTestId("composer-editor")).toHaveCount(0);

    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      const view = window.contentView.children.find(child => child.webContents && child.webContents !== window.webContents);
      return view.webContents.executeJavaScript("document.querySelector('a').click()", true);
    });
    await expect.poll(() => nativeState(app)).toMatchObject({ title: "Second page", visible: true });
    await page.getByTestId("app-channel-view").getByRole("button", { name: "Go back" }).click({ timeout: 5000 });
    await expect.poll(() => nativeState(app)).toMatchObject({ title: "App sample", visible: true });

    await page.getByRole("button", { name: "Edit Name" }).click();
    await expect.poll(() => nativeState(app)).toMatchObject({ visible: false });
    const renamed = name + "-renamed";
    await page.getByRole("dialog").getByRole("textbox").fill(renamed);
    await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByTestId("app-channel-view")).toContainText(renamed);
    await expect.poll(() => nativeState(app)).toMatchObject({ visible: true });
    await page.getByTestId("channel-row-general").click();
    await expect.poll(() => nativeState(app)).toBeNull();
    await page.getByTestId("search-input").fill(renamed);
    await expect(page.getByTestId("search-channel-" + renamed)).toBeVisible();
    await page.getByTestId("search-channel-" + renamed).click();
    await expect.poll(() => nativeState(app)).toMatchObject({ title: "App sample", visible: true });

    const id = created[0];
    const privateResponse = await api(request, owner.token, "/channels", {
      method: "POST", data: { name: privateName, type: "private", kind: "app", appUrl: website },
    });
    expect(privateResponse.ok(), await privateResponse.text()).toBeTruthy();
    const privateId = (await privateResponse.json()).channel.id;
    created.push(privateId);
    const catalog = await (await api(request, member.token, "/channels?scope=all&catalog=1&q=app-")).json();
    expect(catalog.channels.map(channel => channel.id)).toContain(id);
    expect(catalog.channels.map(channel => channel.id)).not.toContain(privateId);
    expect((await api(request, member.token, "/channels/" + privateId)).status()).toBe(403);
    expect((await api(request, member.token, "/channels/" + privateId + "/join", { method: "POST" })).status()).toBe(403);
    expect((await api(request, member.token, "/channels/" + id + "/join", { method: "POST" })).ok()).toBeTruthy();
    expect((await api(request, member.token, "/channels/" + id + "/leave", { method: "POST" })).ok()).toBeTruthy();
    expect((await api(request, owner.token, "/channels/" + privateId + "/members", { method: "POST", data: { userId: member.user.id } })).ok()).toBeTruthy();
    expect((await api(request, member.token, "/channels/" + privateId)).ok()).toBeTruthy();
    expect((await api(request, member.token, "/channels/" + privateId + "/leave", { method: "POST" })).ok()).toBeTruthy();
    expect((await api(request, member.token, "/channels/" + privateId)).status()).toBe(403);
    expect((await api(request, owner.token, "/channels/" + id + "/archive", { method: "POST", data: { archived: true } })).status()).toBe(400);
    expect((await api(request, owner.token, "/channels/" + id + "/messages", { method: "POST", data: { body: "invalid" } })).status()).toBe(400);
    expect((await api(request, owner.token, "/channels/" + id + "/messages")).status()).toBe(400);
    expect((await api(request, owner.token, "/channels", { method: "POST", data: { name: "invalid-" + suffix, kind: "app", appUrl: "http://example.com" } })).status()).toBe(400);
    const webCatalog = await (await api(request, owner.token, "/channels?scope=all&catalog=1&q=app-", { desktop: false })).json();
    expect(webCatalog.channels.map(channel => channel.id)).not.toContain(id);
    const webJoined = await (await api(request, owner.token, "/channels", { desktop: false })).json();
    expect(webJoined.channels.map(channel => channel.id)).not.toContain(id);
    expect((await api(request, owner.token, "/channels/" + id, { desktop: false })).status()).toBe(404);
    expect((await api(request, owner.token, "/channels/by-name/" + renamed, { desktop: false })).status()).toBe(404);
    expect((await api(request, owner.token, "/channels", { method: "POST", desktop: false, data: { name: "web-" + suffix, kind: "app", appUrl: website } })).status()).toBe(403);

    browser = await chromium.launch(process.env.ECHO_WEB_CHROMIUM ? { executablePath: process.env.ECHO_WEB_CHROMIUM } : {});
    const webPage = await browser.newPage();
    await webPage.addInitScript(token => localStorage.setItem("echo.token", token), owner.token);
    await webPage.goto(base);
    await expect(webPage.getByTestId("rail-logout")).toBeVisible();
    await expect(webPage.getByTestId("channel-row-" + renamed)).toHaveCount(0);
    await webPage.getByTestId("search-input").fill(renamed);
    await expect(webPage.getByTestId("search-channel-" + renamed)).toHaveCount(0);
    await webPage.getByTestId("search-input").press("Escape");
    await webPage.getByTestId("create-channel").click();
    await expect(webPage.getByTestId("create-channel-app-toggle")).toHaveCount(0);
    await webPage.goto(base + "/channels/" + id);
    await expect(webPage.getByTestId("app-channel-view")).toHaveCount(0);
    await webPage.goto(base + "/channels/general");
    const composer = webPage.getByTestId("composer-editor");
    await expect(composer).toBeVisible();
    const webMentionResponse = webPage.waitForResponse(response => response.url().includes("/api/channels/mention-suggestions") && response.url().includes(renamed));
    await composer.fill("#" + renamed);
    await webMentionResponse;
    const suggestion = webPage.locator(".mention-item").filter({ hasText: "#" + renamed });
    await expect(suggestion).toHaveCount(0);
    await expect(webPage.locator(`.channel-tag[data-app-channel][data-channel-id="${id}"]`)).toHaveCount(0);

    await page.getByTestId("channel-row-general").click();
    const desktopComposer = page.getByTestId("composer-editor");
    await expect(desktopComposer).toBeVisible();
    const desktopMentionResponse = page.waitForResponse(response => response.url().includes("/api/channels/mention-suggestions") && response.url().includes(renamed));
    await desktopComposer.fill("#" + renamed);
    await desktopMentionResponse;
    const desktopSuggestion = page.locator(".mention-item").filter({ hasText: "#" + renamed });
    await expect(desktopSuggestion).toBeVisible();
    await desktopSuggestion.click();
    await desktopComposer.press("Enter");
    const desktopTag = page.locator(`.channel-tag[data-app-channel][data-channel-id="${id}"]`).last();
    await expect(desktopTag).toBeVisible();
    await desktopTag.click();
    await expect(page.getByTestId("app-channel-view")).toContainText(renamed);
    await expect.poll(() => nativeState(app)).toMatchObject({ title: "App sample", visible: true });

    const suggestions = await (await api(request, member.token, "/channels/mention-suggestions?q=app-")).json();
    expect(suggestions.channels.map(channel => channel.id)).toContain(id);
    expect(suggestions.channels.map(channel => channel.id)).not.toContain(privateId);
    expect(suggestions.channels.every(channel => channel.appUrl === undefined)).toBe(true);

    await page.getByRole("button", { name: "Delete channel" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete channel" }).click();
    await expect.poll(() => nativeState(app)).toBeNull();
    expect((await api(request, owner.token, "/channels/" + id)).status()).toBe(404);

    if (process.env.ECHO_APPS_LIVE === "1") {
      await app.evaluate(({ session }, partition) => session.fromPartition(partition).protocol.unhandle("https"), partition);
      for (const [label, url, expectedHost] of [
        ["google", "https://www.google.com/", "google.com"],
        ["youtube", "https://www.youtube.com/", "youtube.com"],
        ["github", "https://github.com/ArielBerkovich/Echo/pulls", "github.com"],
        ["outlook", "https://outlook.office.com/mail/", ["outlook.office.com", "outlook.office365.com", "login.microsoftonline.com", "login.live.com", "outlook.com"]],
        ["outlook-personal", "https://outlook.live.com/mail/", ["outlook.live.com", "login.live.com", "outlook.com", "www.microsoft.com"]],
      ]) {
        const liveName = "app-" + label + "-" + suffix;
        const response = await api(request, owner.token, "/channels", { method: "POST", data: { name: liveName, kind: "app", type: "public", appUrl: url } });
        expect(response.ok(), await response.text()).toBeTruthy();
        const live = (await response.json()).channel;
        created.push(live.id);
        await page.reload();
        await expect(page.getByTestId("channel-row-" + liveName)).toBeVisible();
        await page.getByTestId("channel-row-" + liveName).click();
        await expect.poll(async () => {
          const state = await nativeState(app);
          if (!state?.url || !state.visible || !state.title) return false;
          const host = new URL(state.url).hostname;
          return [expectedHost].flat().some(expected => host === expected || host.endsWith("." + expected));
        }, { timeout: 25000, message: "Expected live " + label + " website to load" }).toBe(true);
        const state = await nativeState(app);
        console.log(label + " loaded:", state.title, "(" + new URL(state.url).hostname + ")");
      }
    }
  } finally {
    await browser?.close();
    await app.close();
    for (const id of created) await api(request, owner.token, "/channels/" + id, { method: "DELETE" });
  }
});
