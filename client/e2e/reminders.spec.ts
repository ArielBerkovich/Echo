import { io } from "socket.io-client";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { seedWorkspaceFixture, requestAsToken, messageById } from "./helpers.js";

let fixture: Awaited<ReturnType<typeof seedWorkspaceFixture>>;
test.beforeEach(async ({ page }) => {
  fixture = await seedWorkspaceFixture(page);
  const { items } = await requestAsToken(page, fixture.alice.token, "/reminders");
  for (const item of items) await requestAsToken(page, fixture.alice.token, `/reminders/${item.id}`, { method: "DELETE" });
});

test.afterEach(async ({ page }) => {
  if (!fixture) return;
  const { items } = await requestAsToken(page, fixture.alice.token, "/reminders");
  for (const item of items) await requestAsToken(page, fixture.alice.token, `/reminders/${item.id}`, { method: "DELETE" });
});

for (const layout of [
  { name: "desktop", width: 1280, height: 850, overflow: false },
  { name: "short desktop", width: 1280, height: 400, overflow: true },
  { name: "mobile", width: 375, height: 812, overflow: true },
]) {
  test(`Reminders is the last rail destination on ${layout.name}`, async ({ page }) => {
    await page.setViewportSize({ width: layout.width, height: layout.height });
    await page.goto("/saved");
    await expect(page.getByTestId("saved-header")).toBeVisible();

    const railButtons = page.locator(".rail-top > button, .rail-top > .rail-more-wrap > button");
    const reminders = page.getByTestId("rail-reminders");
    await expect(railButtons.last()).toHaveAttribute("data-testid", "rail-reminders");
    await expect(reminders).toBeInViewport();
    if (layout.overflow) {
      await expect(page.getByTestId("sidebar-more")).toBeVisible();
      await page.getByTestId("sidebar-more").click();
      await expect(page.getByTestId("more-browse-channels")).toBeVisible();
      await expect(page.getByTestId("open-groups")).toBeVisible();
      await page.keyboard.press("Escape");
    } else {
      await expect(page.getByTestId("rail-browse")).toBeVisible();
      await expect(page.getByTestId("rail-groups")).toBeVisible();
    }

    await expect.poll(() => railButtons.evaluateAll((buttons, horizontal) => {
      const centers = buttons.map(button => {
        const box = button.getBoundingClientRect();
        return horizontal ? box.x + box.width / 2 : box.y + box.height / 2;
      });
      return centers.slice(0, -1).every(center => center < centers[centers.length - 1]);
    }, layout.width <= 760)).toBe(true);

    // DOM order also determines keyboard order; CSS ordering alone is insufficient.
    await railButtons.nth((await railButtons.count()) - 2).focus();
    await page.keyboard.press("Tab");
    await expect(reminders).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/reminders$/);
    await expect(page.getByTestId("reminders-header")).toBeVisible();
    await expect(reminders).toHaveAttribute("aria-current", "page");
    await page.reload();
    await expect(page.getByTestId("reminders-header")).toBeVisible();
    await expect(railButtons.last()).toHaveAttribute("data-testid", "rail-reminders");
    await expect(reminders).toHaveAttribute("aria-current", "page");
  });
}

for (const viewport of [{ width: 1280, height: 850 }, { width: 375, height: 812 }]) {
  test(`multiple reminders queue below the toolbar at ${viewport.width}px`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(viewport);
    const dueAt = new Date(Date.now() + 2000).toISOString();
    for (const message of [fixture.messages.searchHit, fixture.messages.formatted, fixture.messages.threadReply]) {
      await requestAsToken(page, fixture.alice.token, "/reminders", { method: "POST", body: { messageId: message.id, dueAt } });
    }
    await expect.poll(() => Date.now() > new Date(dueAt).getTime()).toBe(true);
    await page.goto("/reminders");
    const alert = page.getByTestId("reminder-alert");
    await expect(alert).toContainText("2 more reminders due");
    await expect(page.getByTestId("reminder-item")).toHaveCount(3);
    await expect(page.getByTestId("rail-badge-reminders")).toHaveText("3");

    const box = await alert.boundingBox();
    const toolbar = await page.locator(".workspace-search").boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(toolbar.y + toolbar.height);
    expect(box.y).toBeLessThan(viewport.height / 3);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);

    // Claim responses may finish in any order: check queue progression without
    // assuming which message happens to be first.
    const preview = alert.locator('p[role="status"]');
    const first = await preview.innerText();
    await alert.getByRole("button", { name: "Dismiss notification", exact: true }).click();
    await expect(alert).toContainText("1 more reminder due");
    await expect(preview).not.toHaveText(first);
    await expect(page.getByTestId("reminder-item")).toHaveCount(3);

    const second = await preview.innerText();
    await alert.getByRole("button", { name: "Done", exact: true }).click();
    await expect(preview).not.toHaveText(second);
    await expect(page.getByTestId("reminder-item")).toHaveCount(2);
    await expect(page.getByTestId("rail-badge-reminders")).toHaveText("2");
    await alert.getByRole("button", { name: "Snooze", exact: true }).click();
    await page.getByRole("button", { name: "In 30 minutes", exact: true }).click();
    await expect(alert).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Due (1)", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Upcoming (1)", exact: true })).toBeVisible();
    await expect(page.getByTestId("rail-badge-reminders")).toHaveText("1");
  });
}

test("schedule from a message, undo, reschedule, reload, jump, and cancel", async ({ page }) => {
  await page.goto(`/channels/${fixture.generalChannel.id}`);
  const message = messageById(page, fixture.messages.searchHit.id);
  await message.scrollIntoViewIfNeeded();
  await message.hover();
  await page.getByTestId(`message-${fixture.messages.searchHit.id}-more`).click();
  await page.getByRole("menuitem", { name: "Remind me", exact: true }).click();
  await expect(page.getByTestId("reminder-dialog")).toBeVisible();
  await page.getByRole("button", { name: "In 30 minutes", exact: true }).click();
  await expect(page.getByText(/Reminder set for/)).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => (await requestAsToken(page, fixture.alice.token, "/reminders")).items.length).toBe(0);

  await message.hover();
  await page.getByTestId(`message-${fixture.messages.searchHit.id}-more`).click();
  await page.getByRole("menuitem", { name: "Remind me", exact: true }).click();
  await page.getByRole("button", { name: "Tomorrow at 9:00", exact: true }).click();
  await page.getByTestId("rail-reminders").click();
  await expect(page.getByTestId("reminders-header")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Upcoming/ })).toBeVisible();
  await page.reload();
  const item = page.getByTestId("reminder-item");
  await expect(item).toContainText(fixture.messages.searchHit.body);
  await item.getByRole("button", { name: "Reschedule", exact: true }).click();
  await page.getByLabel("Custom date and time", { exact: true }).fill("2000-01-01T09:00");
  await page.getByRole("button", { name: "Set reminder", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("future");
  await page.getByRole("button", { name: "In a week at 9:00", exact: true }).click();
  await item.getByRole("button", { name: "Open message", exact: true }).click();
  await expect(message).toBeInViewport();
  await page.goBack();
  await page.getByTestId("reminder-item").getByRole("button", { name: "Cancel reminder", exact: true }).click();
  await expect(page.getByText("No reminders yet", { exact: true })).toBeVisible();
});

test("overdue reminders notify after reconnect, snooze, and remain until completed", async ({ page }) => {
  test.setTimeout(60_000);
  const { reminder } = await requestAsToken(page, fixture.alice.token, "/reminders", {
    method: "POST", body: { messageId: fixture.messages.searchHit.id, dueAt: new Date(Date.now() + 1200).toISOString() },
  });
  await expect.poll(() => Date.now() > new Date(reminder.dueAt).getTime()).toBe(true);
  await page.goto("/reminders");
  await expect(page.getByTestId("reminder-alert")).toBeVisible();
  await page.getByRole("button", { name: "Dismiss notification", exact: true }).click();
  await expect(page.getByTestId("reminder-item")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: /Due/ })).toBeVisible();
  await expect(page.getByTestId("reminder-alert")).toHaveCount(0);
  await page.getByTestId("reminder-item").getByRole("button", { name: "Snooze", exact: true }).click();
  await page.getByRole("button", { name: "In 30 minutes", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Upcoming/ })).toBeVisible();
  const result = await requestAsToken(page, fixture.alice.token, "/reminders");
  expect(result.items[0].notifiedAt).toBeNull();
  const nextDueAt = new Date(Date.now() + 1200).toISOString();
  await requestAsToken(page, fixture.alice.token, `/reminders/${reminder.id}`, { method: "PATCH", body: { dueAt: nextDueAt } });
  await expect(page.getByTestId("reminder-alert")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("reminder-alert").getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("No reminders yet", { exact: true })).toBeVisible();
});

test("API enforces ownership, access changes, input validation, and atomic alerts", async ({ page }) => {
  const { channel } = await requestAsToken(page, fixture.alice.token, "/channels", { method: "POST", body: { name: `reminder-private-${Date.now()}`, type: "private" } });
  const { message } = await requestAsToken(page, fixture.alice.token, `/channels/${channel.id}/messages`, { method: "POST", body: { body: "Private reminder content" } });
  await expect(requestAsToken(page, fixture.bob.token, "/reminders", { method: "POST", body: { messageId: message.id, dueAt: new Date(Date.now() + 60_000).toISOString() } })).rejects.toThrow("unavailable");
  await expect(requestAsToken(page, fixture.alice.token, "/reminders", { method: "POST", body: { messageId: message.id, dueAt: "bad-date" } })).rejects.toThrow("future");
  const dueAt = new Date(Date.now() + 1000).toISOString();
  const { reminder } = await requestAsToken(page, fixture.alice.token, "/reminders", { method: "POST", body: { messageId: message.id, dueAt } });
  expect((await requestAsToken(page, fixture.bob.token, "/reminders")).items).toEqual([]);
  await expect(requestAsToken(page, fixture.bob.token, `/reminders/${reminder.id}`, { method: "PATCH", body: { dueAt: new Date(Date.now() + 60_000).toISOString() } })).rejects.toThrow("not found");
  await expect(requestAsToken(page, fixture.bob.token, `/reminders/${reminder.id}`, { method: "DELETE" })).rejects.toThrow("not found");
  await expect.poll(() => Date.now() > new Date(dueAt).getTime()).toBe(true);
  const claims = await Promise.all([1, 2].map(() => requestAsToken(page, fixture.alice.token, `/reminders/${reminder.id}/notify`, { method: "POST", body: { dueAt } })));
  expect(claims.filter(claim => claim.claimed)).toHaveLength(1);
  await requestAsToken(page, fixture.alice.token, `/channels/${channel.id}/members`, { method: "POST", body: { userId: fixture.bob.id } });
  const { reminder: bobReminder } = await requestAsToken(page, fixture.bob.token, "/reminders", { method: "POST", body: { messageId: message.id, dueAt: new Date(Date.now() + 60_000).toISOString() } });
  await requestAsToken(page, fixture.alice.token, `/channels/${channel.id}/members/${fixture.bob.id}`, { method: "DELETE" });
  const bobItems = (await requestAsToken(page, fixture.bob.token, "/reminders")).items;
  expect(bobItems.find(item => item.id === bobReminder.id).message).toBeNull();
  await requestAsToken(page, fixture.bob.token, `/reminders/${bobReminder.id}`, { method: "DELETE" });
  const socket = io(process.env.ECHO_E2E_BASE_URL || "http://127.0.0.1:5173", { auth: { token: fixture.alice.token }, transports: ["websocket"] });
  try {
    await new Promise<void>((resolve, reject) => { socket.once("connect", resolve); socket.once("connect_error", reject); });
    const result = await socket.timeout(5000).emitWithAck("message:delete", { messageId: message.id });
    expect(result.ok).toBe(true);
  } finally { socket.disconnect(); }
  const { items } = await requestAsToken(page, fixture.alice.token, "/reminders");
  expect(items[0].message).toBeNull();
  await requestAsToken(page, fixture.alice.token, `/reminders/${reminder.id}`, { method: "DELETE" });
});

test("mobile reminder view fits a small viewport", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await requestAsToken(page, fixture.alice.token, "/reminders", { method: "POST", body: { messageId: fixture.messages.searchHit.id, dueAt: new Date(Date.now() + 60_000).toISOString() } });
  await page.goto("/reminders");
  await expect(page.getByTestId("reminder-item")).toBeVisible();
  await expect(page.getByTestId("rail-reminders")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Reschedule", exact: true }).click();
  await expect(page.getByTestId("reminder-dialog")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("reminder-dialog")).toHaveCount(0);
  await page.setViewportSize({ width: 812, height: 375 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("reminders jump to thread replies and direct messages", async ({ page }) => {
  for (const message of [fixture.messages.threadReply, fixture.messages.dmMessage]) {
    const { reminder } = await requestAsToken(page, fixture.alice.token, "/reminders", { method: "POST", body: { messageId: message.id, dueAt: new Date(Date.now() + 60_000).toISOString() } });
    await page.goto("/reminders");
    await page.getByTestId("reminder-item").getByRole("button", { name: "Open message", exact: true }).click();
    await expect(messageById(page, message.id)).toBeInViewport();
    if (message.parentId) await expect(page).toHaveURL(/thread=/);
    await requestAsToken(page, fixture.alice.token, `/reminders/${reminder.id}`, { method: "DELETE" });
  }
});

async function openMessageReminder(page: Page, messageId: string) {
  await page.goto(`/channels/${fixture.generalChannel.id}?message=${messageId}`);
  const message = messageById(page, messageId);
  await expect(message).toBeInViewport();
  await message.hover();
  await page.getByTestId(`message-${messageId}-more`).click();
  await page.getByRole("menuitem", { name: "Remind me", exact: true }).click();
  await expect(page.getByTestId("reminder-dialog")).toBeVisible();
}

async function captureBackgroundNotifications(page: Page, enabled = true) {
  // Substitute only the OS bridge. Scheduling, alert claims, persistence, and
  // navigation still use the running client, API, database, and sockets.
  await page.addInitScript(({ enabled }) => {
    const target = window as any;
    target.reminderNotifications = [];
    target.echoDesktopNotifications = {
      onNotificationClick: callback => { target.clickReminderNotification = callback; },
      showNotification: notification => {
        const id = `notification-${target.reminderNotifications.length + 1}`;
        target.reminderNotifications.push({ ...notification, id });
        return id;
      },
    };
    document.hasFocus = () => false;
    localStorage.setItem("echo.notify", enabled ? "on" : "off");
  }, { enabled });
}

test("custom scheduling persists the local time and rescheduling the same message keeps one reminder", async ({ page }) => {
  const messageId = fixture.messages.searchHit.id;
  await openMessageReminder(page, messageId);
  const { local, iso } = await page.evaluate(() => {
    const date = new Date();
    date.setDate(date.getDate() + 2);
    date.setHours(14, 35, 0, 0);
    const pad = (value: number) => String(value).padStart(2, "0");
    return {
      local: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T14:35`,
      iso: date.toISOString(),
    };
  });
  await page.getByLabel("Custom date and time", { exact: true }).fill(local);
  await page.getByRole("button", { name: "Set reminder", exact: true }).click();
  await expect(page.getByTestId("reminder-dialog")).toHaveCount(0);
  const initial = (await requestAsToken(page, fixture.alice.token, "/reminders")).items;
  expect(initial).toHaveLength(1);
  expect(initial[0].dueAt).toBe(iso);
  expect(initial[0].message.id).toBe(messageId);

  await page.goto("/reminders");
  await page.reload();
  await expect(page.getByTestId("reminder-item")).toContainText(fixture.messages.searchHit.body);
  await expect(page.getByTestId("reminder-item").locator("time")).toHaveAttribute("datetime", iso);

  await openMessageReminder(page, messageId);
  await page.getByRole("button", { name: "In a week at 9:00", exact: true }).click();
  await expect(page.getByTestId("reminder-dialog")).toHaveCount(0);
  const updated = (await requestAsToken(page, fixture.alice.token, "/reminders")).items;
  expect(updated).toHaveLength(1);
  expect(updated[0].id).toBe(initial[0].id);
  expect(new Date(updated[0].dueAt).getTime()).toBeGreaterThan(new Date(iso).getTime());
});

test("a reminder that becomes due while disconnected alerts after reconnecting", async ({ page, context }) => {
  test.setTimeout(60_000);
  const dueAt = new Date(Date.now() + 5000).toISOString();
  await requestAsToken(page, fixture.alice.token, "/reminders", {
    method: "POST", body: { messageId: fixture.messages.searchHit.id, dueAt },
  });
  await page.goto("/reminders");
  await expect(page.getByRole("heading", { name: "Upcoming (1)", exact: true })).toBeVisible();
  try {
    await context.setOffline(true);
    await expect.poll(() => Date.now() > new Date(dueAt).getTime()).toBe(true);
    await expect(page.getByTestId("reminder-alert")).toHaveCount(0);
  } finally { await context.setOffline(false); }

  await expect(page.getByTestId("reminder-alert")).toContainText("Welcome search result", { timeout: 25_000 });
  await expect(page.getByRole("heading", { name: "Due (1)", exact: true })).toBeVisible();
  await page.getByTestId("reminder-alert").getByRole("button", { name: "Open message", exact: true }).click();
  await expect(messageById(page, fixture.messages.searchHit.id)).toBeInViewport();
  await page.getByTestId("rail-reminders").click();
  await expect(page.getByTestId("reminder-item")).toHaveCount(1);
});

test("only one tab alerts for a due reminder and completion syncs to the other tab", async ({ page, context }) => {
  test.setTimeout(60_000);
  const other = await context.newPage();
  try {
    await captureBackgroundNotifications(page);
    await captureBackgroundNotifications(other);
    await other.addInitScript(token => localStorage.setItem("echo.token", token), fixture.alice.token);
    const { reminder } = await requestAsToken(page, fixture.alice.token, "/reminders", {
      method: "POST", body: { messageId: fixture.messages.searchHit.id, dueAt: new Date(Date.now() + 60_000).toISOString() },
    });
    await Promise.all([page.goto("/reminders"), other.goto("/reminders")]);
    await expect(page.getByTestId("reminder-item")).toHaveCount(1);
    await expect(other.getByTestId("reminder-item")).toHaveCount(1);
    await requestAsToken(page, fixture.alice.token, `/reminders/${reminder.id}`, {
      method: "PATCH", body: { dueAt: new Date(Date.now() + 1500).toISOString() },
    });
    await expect.poll(async () => {
      const counts = await Promise.all([page, other].map(tab => tab.evaluate(() => (window as any).reminderNotifications.length)));
      return counts.reduce((total, count) => total + count, 0);
    }, { timeout: 25_000 }).toBe(1);

    const counts = await Promise.all([page, other].map(tab => tab.getByTestId("reminder-alert").count()));
    expect(counts.reduce((total, count) => total + count, 0)).toBe(1);
    const winner = counts[0] ? page : other;
    const notification = await winner.evaluate(() => (window as any).reminderNotifications[0]);
    expect(notification.title).toBe("Message reminder");
    expect(notification.tag).toBe(`reminder-${reminder.id}`);
    expect(notification.body).toContain("Welcome search result");
    await winner.getByTestId("reminder-alert").getByRole("button", { name: "Done", exact: true }).click();
    for (const tab of [page, other]) {
      await expect(tab.getByText("No reminders yet", { exact: true })).toBeVisible();
      await expect(tab.getByTestId("rail-badge-reminders")).toHaveCount(0);
    }
    expect((await requestAsToken(page, fixture.alice.token, "/reminders")).items).toEqual([]);
  } finally { await other.close(); }
});

test("background notification click opens the source message without completing its reminder", async ({ page }) => {
  await captureBackgroundNotifications(page);
  const dueAt = new Date(Date.now() + 1500).toISOString();
  await requestAsToken(page, fixture.alice.token, "/reminders", {
    method: "POST", body: { messageId: fixture.messages.searchHit.id, dueAt },
  });
  await expect.poll(() => Date.now() > new Date(dueAt).getTime()).toBe(true);
  await page.goto("/reminders");
  await expect.poll(() => page.evaluate(() => (window as any).reminderNotifications.length)).toBe(1);
  await page.evaluate(() => {
    const target = window as any;
    target.clickReminderNotification(target.reminderNotifications[0].id);
  });
  await expect(messageById(page, fixture.messages.searchHit.id)).toBeInViewport();
  expect((await requestAsToken(page, fixture.alice.token, "/reminders")).items).toHaveLength(1);
});

test("disabled desktop notifications still allow the in-app reminder and completion", async ({ page }) => {
  await captureBackgroundNotifications(page, false);
  const dueAt = new Date(Date.now() + 1500).toISOString();
  await requestAsToken(page, fixture.alice.token, "/reminders", {
    method: "POST", body: { messageId: fixture.messages.searchHit.id, dueAt },
  });
  await expect.poll(() => Date.now() > new Date(dueAt).getTime()).toBe(true);
  await page.goto("/reminders");
  await expect(page.getByTestId("reminder-alert")).toBeVisible();
  expect(await page.evaluate(() => (window as any).reminderNotifications)).toEqual([]);
  await page.getByTestId("reminder-alert").getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("No reminders yet", { exact: true })).toBeVisible();
});
