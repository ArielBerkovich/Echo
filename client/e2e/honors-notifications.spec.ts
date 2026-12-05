import { expect, test as base } from "@playwright/test";
import { apiRequestUrl, dmRow, registerUser, requestAsToken, seedToken, uniqueSuffix } from "./helpers.js";

type Session = { token: string; user: { id: string; displayName: string; isAdmin?: boolean } };

type HonorsFixture = {
  admin: Session;
  recipient: Session;
  medal: { _id: string; name: string };
  award: (message?: string) => Promise<string>;
  revoke: (id: string) => Promise<unknown>;
  trackAward: (id: string) => void;
};

const test = base.extend<{ honors: HonorsFixture }>({
  honors: async ({ page }, use) => {
    const suffix = uniqueSuffix().replace(/[^a-z0-9]/gi, "").slice(-10).replace(/\d/g, (digit) => "abcdefghij"[Number(digit)]);
    const recipient = await registerUser(page, {
      username: `honors.recipient${suffix}`,
      displayName: `Honors Recipient${suffix}`,
    });
    const adminToken = process.env.E2E_ADMIN_TOKEN;
    const login = adminToken ? null : await page.request.post(apiRequestUrl("/api/auth/login"), {
      data: { username: "admin", password: process.env.E2E_ADMIN_PASSWORD || "Password1" },
    });
    test.skip(login && !login.ok() && !process.env.E2E_ADMIN_PASSWORD, "Set E2E_ADMIN_PASSWORD or E2E_ADMIN_TOKEN for Honors coverage");
    if (login) expect(login.ok()).toBe(true);
    const admin = adminToken
      ? { token: adminToken, ...await requestAsToken(page, adminToken, "/auth/me") }
      : await login.json();
    expect(admin.user.isAdmin).toBe(true);

    const configPath = "/honors/admin/config";
    const { medalGivers = [] } = await requestAsToken(page, admin.token, configPath);
    const previousGiverIds = medalGivers.map((giver) => giver._id);
    test.skip(previousGiverIds.length > 0 && !previousGiverIds.includes(admin.user.id), "Use an isolated workspace or an admin account with medal giver access");
    const addedAdminAsGiver = !previousGiverIds.includes(admin.user.id);
    const awards: string[] = [];
    try {
      if (addedAdminAsGiver) await requestAsToken(page, admin.token, configPath, { method: "PUT", body: { medalGiverIds: [...previousGiverIds, admin.user.id] } });
      const { medals } = await requestAsToken(page, admin.token, "/honors");
      const medal = medals.find((entry) => entry.name === "Honors notification E2E") ??
        (await requestAsToken(page, admin.token, "/honors/medals", {
          method: "POST",
          body: { name: "Honors notification E2E", structure: "rosette", emblem: "outline-compass-rose" },
        })).medal;
      const awardPath = `/honors/users/${recipient.user.id}/awards`;
      const award = async (recognitionMessage = "") => {
        const { award } = await requestAsToken(page, admin.token, awardPath, {
          method: "POST", body: { medalId: medal._id, recognitionMessage },
        });
        awards.push(award._id);
        return award._id;
      };

      await requestAsToken(page, admin.token, "/users/me/onboarded", { method: "POST" });
      await requestAsToken(page, recipient.token, "/users/me/onboarded", { method: "POST" });
      await seedToken(page, recipient.token);
      await use({
        admin, recipient, medal, award,
        trackAward: (id) => awards.push(id),
        revoke: (id) => requestAsToken(page, admin.token, `/honors/awards/${id}`, { method: "DELETE" }),
      });
    } finally {
      for (const id of awards) await requestAsToken(page, admin.token, `/honors/awards/${id}`, { method: "DELETE" });
      if (addedAdminAsGiver) await requestAsToken(page, admin.token, configPath, { method: "PUT", body: { medalGiverIds: previousGiverIds } });
    }
  },
});

// These tests may temporarily configure medal giver access in a freshly provisioned workspace.
test.describe.configure({ mode: "default" });

const notification = (page) => page.getByRole("complementary", { name: "Medal notification" });

test("delivers an offline medal award and keeps it visible until acknowledged", async ({ page, honors }) => {
  const { admin, recipient, medal, award } = honors;
  // Award while the recipient has no browser session, then open Echo as them.
  const message = "Thank you for helping the team deliver the launch.";
  await award(message);
  await page.goto("/");
  const notice = page.getByRole("complementary", { name: "Medal notification" });
  await expect(notice).toContainText(medal.name);
  await expect(notice).toContainText(admin.user.displayName);
  await expect(notice).toContainText(message);
  await expect(notice.locator("img")).toBeVisible();

  await page.clock.install();
  await page.clock.fastForward(5000);
  await expect(notice).toBeVisible();
  await page.reload();
  await expect(notice).toContainText(message);

  await notice.getByRole("button", { name: "View medal" }).click();
  const details = page.getByRole("dialog", { name: medal.name });
  await expect(details).toContainText(message);
  await expect(details.locator("img")).toBeVisible();
  await details.getByRole("button", { name: "Close" }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(notice).toHaveCount(0);

  // Dismiss a second award independently, including one with no message.
  await award("");
  await page.reload();
  await expect(notice).toContainText(medal.name);
  await expect(notice).not.toContainText(message);
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(notice).toHaveCount(0);
  const inbox = await requestAsToken(page, recipient.token, "/honors/notifications");
  expect(inbox.awards).toEqual([]);
});

test("delivers a medal to an already-open workspace without reloading", async ({ page, honors }) => {
  const initialInbox = page.waitForResponse((r) => r.url().endsWith("/api/honors/notifications") && r.ok());
  await page.goto("/");
  await initialInbox;
  await expect(page.getByTestId("app-root")).toBeVisible();
  await expect(notification(page)).toHaveCount(0);
  await honors.award("Your work made the release possible.");
  await expect(notification(page)).toContainText("Your work made the release possible.");
});

test("queues multiple awards and acknowledges each independently", async ({ page, honors }) => {
  const first = await honors.award("First contribution");
  const second = await honors.award("Second contribution");
  await page.goto("/");
  const notice = notification(page);
  await expect(notice).toContainText("Second contribution");
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toContainText("First contribution");
  const { awards } = await requestAsToken(page, honors.recipient.token, "/honors/notifications");
  expect(awards.map((award) => award._id)).toEqual([first]);
  expect(awards.map((award) => award._id)).not.toContain(second);
});

test("removes an unread notification when its medal is revoked", async ({ page, honors }) => {
  const id = await honors.award("Recognition to revoke");
  await page.goto("/");
  await expect(notification(page)).toContainText("Recognition to revoke");
  await honors.revoke(id);
  await expect(notification(page)).toHaveCount(0);
  const { awards } = await requestAsToken(page, honors.recipient.token, "/honors/notifications");
  expect(awards).toEqual([]);
});

test("keeps notifications private and ignores acknowledgement by another user", async ({ page, honors }) => {
  const id = await honors.award("Private to the recipient");
  const { awards: adminInbox } = await requestAsToken(page, honors.admin.token, "/honors/notifications");
  expect(adminInbox.map((award) => award._id)).not.toContain(id);
  await requestAsToken(page, honors.admin.token, `/honors/notifications/${id}`, { method: "PATCH" });
  await page.goto("/");
  await expect(notification(page)).toContainText("Private to the recipient");
});

test("blocks awards from non-givers and self-awards from a medal giver", async ({ page, honors }) => {
  const attempts = [
    { token: honors.recipient.token, recipientId: honors.admin.user.id },
    { token: honors.admin.token, recipientId: honors.admin.user.id },
    { token: honors.admin.token, recipientId: honors.admin.user.id.toUpperCase() },
  ];
  for (const { token, recipientId } of attempts) {
    const response = await page.request.post(apiRequestUrl(`/api/honors/users/${recipientId}/awards`), {
      headers: { Authorization: `Bearer ${token}` },
      data: { medalId: honors.medal._id },
    });
    expect(response.status()).toBe(403);
  }
});

test("allows multiple medal givers, including non-administrators", async ({ page, honors }) => {
  const configPath = "/honors/admin/config";
  const { medalGivers = [] } = await requestAsToken(page, honors.admin.token, configPath);
  const previousIds = medalGivers.map((giver) => giver._id);
  const nextIds = [...new Set([...previousIds, honors.recipient.user.id])];
  let awardId: string | undefined;
  try {
    await requestAsToken(page, honors.admin.token, configPath, { method: "PUT", body: { medalGiverIds: nextIds } });
    const { canAward } = await requestAsToken(page, honors.recipient.token, "/honors");
    expect(canAward).toBe(true);
    const { award } = await requestAsToken(page, honors.recipient.token, `/honors/users/${honors.admin.user.id}/awards`, {
      method: "POST", body: { medalId: honors.medal._id, recognitionMessage: "Recognized by a second medal giver." },
    });
    awardId = award._id;
    expect(award.awardedBy.id).toBe(honors.recipient.user.id);
  } finally {
    if (awardId) await requestAsToken(page, honors.admin.token, `/honors/awards/${awardId}`, { method: "DELETE" });
    await requestAsToken(page, honors.admin.token, configPath, { method: "PUT", body: { medalGiverIds: previousIds } });
  }
});

test("keeps the award in profile data after notification dismissal", async ({ page, honors }) => {
  const id = await honors.award("Recognition remains on the profile");
  await page.goto("/");
  const notice = notification(page);
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toHaveCount(0);
  const { awards } = await requestAsToken(page, honors.recipient.token, `/honors/users/${honors.recipient.user.id}`);
  expect(awards.find((award) => award._id === id)).toMatchObject({
    recognitionMessage: "Recognition remains on the profile",
    medal: { name: honors.medal.name },
  });
});

async function openRecipientProfile(observer, honors) {
  await requestAsToken(observer, honors.admin.token, "/dms", {
    method: "POST", body: { userId: honors.recipient.user.id },
  });
  await seedToken(observer, honors.admin.token);
  await observer.goto("/");
  await observer.getByTestId("rail-dms").click();
  await dmRow(observer, honors.recipient.user.displayName).locator(".dm-open").click();
  await observer.getByTestId("channel-title").click();
  return observer.getByTestId("profile-modal");
}

test("awards a medal through the medal giver UI without a message", async ({ page, browser, baseURL, honors }) => {
  const giver = await browser.newPage({ baseURL });
  try {
    const profile = await openRecipientProfile(giver, honors);
    await profile.getByRole("button", { name: "Award Medal" }).click();
    const dialog = giver.getByRole("dialog", { name: "Award a medal" });
    const choice = dialog.getByRole("radio", { name: honors.medal.name, exact: true });
    await choice.locator("..").click();
    await expect(choice).toBeChecked();
    await expect(dialog.getByRole("textbox", { name: "Personal message (optional)" })).toBeEmpty();
    await giver.route(`**/api/honors/users/${honors.recipient.user.id}`, (route) =>
      route.fulfill({ status: 503, json: { error: "Profile refresh unavailable" } }));
    const saved = giver.waitForResponse((response) => response.url().endsWith("/awards") && response.request().method() === "POST");
    await dialog.getByRole("button", { name: "Confirm and award" }).click();
    const response = await saved;
    expect(response.ok()).toBe(true);
    const { award } = await response.json();
    honors.trackAward(award._id);
    await expect(profile.getByRole("button", { name: `View ${honors.medal.name}` })).toBeVisible();
    await page.goto("/");
    await expect(notification(page)).toContainText(honors.medal.name);
  } finally {
    await giver.close();
  }
});

test("updates the display-name marker after awards and revocations", async ({ browser, baseURL, honors }) => {
  const observer = await browser.newPage({ baseURL });
  try {
    const profile = await openRecipientProfile(observer, honors);
    const marker = profile.getByRole("img", { name: "Echo Honors medal recipient" });
    await expect(marker).toHaveCount(0);
    const first = await honors.award();
    await expect(marker).toBeVisible();
    const second = await honors.award();
    const refresh = observer.waitForResponse((response) => response.url().endsWith("/api/honors/recipients") && response.ok());
    await honors.revoke(first);
    await refresh;
    await expect(marker).toBeVisible();
    await honors.revoke(second);
    await expect(marker).toHaveCount(0);
  } finally {
    await observer.close();
  }
});

test("remembers dismissal across recipient browser contexts", async ({ page, browser, baseURL, honors }) => {
  await honors.award("One alert across both sessions");
  const other = await browser.newPage({ baseURL });
  try {
    await seedToken(other, honors.recipient.token);
    await Promise.all([page.goto("/"), other.goto("/")]);
    await expect(notification(page)).toBeVisible();
    await expect(notification(other)).toBeVisible();
    await notification(page).getByRole("button", { name: "Dismiss" }).click();
    await expect(notification(page)).toHaveCount(0);
    await expect(notification(other)).toHaveCount(0);
    const refreshed = other.waitForResponse((response) => response.url().endsWith("/api/honors/notifications") && response.ok());
    await other.reload();
    expect((await (await refreshed).json()).awards).toEqual([]);
    await expect(notification(other)).toHaveCount(0);
  } finally {
    await other.close();
  }
});

test("opens the correct medal from a desktop notification click", async ({ page, honors }) => {
  await page.addInitScript(() => {
    document.hasFocus = () => false;
    const alerts = [];
    let click;
    window.echoDesktopNotifications = {
      showNotification: (alert) => { alerts.push(alert); return alert.tag; },
      onNotificationClick: (listener) => { click = listener; },
    };
    window.honorsTestDesktop = { alerts, click: (tag) => click?.(tag) };
  });
  const initialInbox = page.waitForResponse((response) => response.url().endsWith("/api/honors/notifications") && response.ok());
  await page.goto("/");
  await initialInbox;
  const first = await honors.award("First desktop award");
  const firstTag = `honors-${first}`;
  await expect.poll(() => page.evaluate((tag) => window.honorsTestDesktop.alerts.some((alert) => alert.tag === tag), firstTag)).toBe(true);
  await honors.award("Second desktop award");
  await expect(notification(page)).toContainText("Second desktop award");
  await page.evaluate((tag) => window.honorsTestDesktop.click(tag), firstTag);
  const dialog = page.getByRole("dialog", { name: honors.medal.name });
  await expect(dialog).toContainText("First desktop award");
  await expect(dialog).not.toContainText("Second desktop award");
});

test("pages medals and groups in a crowded profile without scrolling", async ({ page, browser, baseURL, honors }) => {
  const groups: string[] = [];
  const observer = await browser.newPage({ baseURL, viewport: { width: 1280, height: 720 } });
  try {
    const suffix = uniqueSuffix().slice(-6);
    const firstMessage = "First medal in a crowded profile";
    await honors.award(firstMessage);
    for (let i = 0; i < 5; i++) {
      if (i < 4) await honors.award(`Additional medal ${i + 1}`);
      const { group } = await requestAsToken(page, honors.admin.token, "/groups", {
        method: "POST", body: { name: `Honors team ${suffix} ${i + 1}`, memberIds: [honors.recipient.user.id] },
      });
      groups.push(group.id);
    }
    const profile = await openRecipientProfile(observer, honors);
    const medalTiles = profile.getByRole("button", { name: `View ${honors.medal.name}`, exact: true });
    await expect(medalTiles).toHaveCount(4);
    await expect(profile.locator(".profile-groups-list button")).toHaveCount(4);
    await expect(profile.getByTestId("profile-message")).toBeInViewport();
    expect(await profile.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
    await profile.getByRole("button", { name: "Next groups page" }).click();
    await expect(profile.locator(".profile-groups-list button")).toHaveCount(1);
    await profile.getByRole("button", { name: "Next medals page" }).click();
    await expect(medalTiles).toHaveCount(1);
    await expect(profile.getByTestId("profile-message")).toBeInViewport();
    expect(await profile.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
    await medalTiles.click();
    await expect(observer.getByRole("dialog", { name: honors.medal.name })).toContainText(firstMessage);
  } finally {
    await observer.close();
    for (const id of groups) await requestAsToken(page, honors.admin.token, `/groups/${id}`, { method: "DELETE" });
  }
});

test("closes an open notification detail when that medal is revoked", async ({ page, honors }) => {
  const id = await honors.award("Revoked while the detail is open");
  await page.goto("/");
  await notification(page).getByRole("button", { name: "View medal" }).click();
  const details = page.getByRole("dialog", { name: honors.medal.name });
  await expect(details).toContainText("Revoked while the detail is open");
  await honors.revoke(id);
  await expect(details).toHaveCount(0);
  await expect(notification(page)).toHaveCount(0);
});

test("ignores repeated acknowledgements and concurrent revocations", async ({ page, honors }) => {
  const id = await honors.award("A single award with repeated actions");
  const inboxPath = `/honors/notifications/${id}`;
  await Promise.all([
    requestAsToken(page, honors.recipient.token, inboxPath, { method: "PATCH" }),
    requestAsToken(page, honors.recipient.token, inboxPath, { method: "PATCH" }),
  ]);
  await Promise.all([honors.revoke(id), honors.revoke(id)]);
  const { awards } = await requestAsToken(page, honors.recipient.token, `/honors/users/${honors.recipient.user.id}`);
  expect(awards.map((award) => award._id)).not.toContain(id);
  const inbox = await requestAsToken(page, honors.recipient.token, "/honors/notifications");
  expect(inbox.awards).toEqual([]);
});

test("keeps older notifications when the inbox exceeds its batch size", async ({ page, honors }) => {
  const oldest = await honors.award("First in a burst of awards");
  for (let index = 1; index <= 25; index++) await honors.award(`Burst award ${index}`);
  const path = "/honors/notifications";
  const before = await requestAsToken(page, honors.recipient.token, path);
  expect(before.awards).toHaveLength(25);
  expect(before.awards.map((award) => award._id)).not.toContain(oldest);
  await requestAsToken(page, honors.recipient.token, `${path}/${before.awards[0]._id}`, { method: "PATCH" });
  const after = await requestAsToken(page, honors.recipient.token, path);
  expect(after.awards).toHaveLength(25);
  expect(after.awards.map((award) => award._id)).toContain(oldest);
});

test("rejects invalid award input without generating a notification", async ({ page, honors }) => {
  const path = apiRequestUrl(`/api/honors/users/${honors.recipient.user.id}/awards`);
  for (const data of [
    { medalId: "missing-medal" },
    { medalId: honors.medal._id, recognitionMessage: "x".repeat(1501) },
  ]) {
    const response = await page.request.post(path, {
      headers: { Authorization: `Bearer ${honors.admin.token}` },
      data,
    });
    expect(response.status()).toBe(400);
  }
  const inbox = await requestAsToken(page, honors.recipient.token, "/honors/notifications");
  expect(inbox.awards).toEqual([]);
});
