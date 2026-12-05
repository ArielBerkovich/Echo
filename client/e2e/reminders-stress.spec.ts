import { test, expect, type Page } from "@playwright/test";
import { io } from "socket.io-client";
import { apiRequestUrl, seedWorkspaceFixture, requestAsToken, uploadAsToken } from "./helpers.js";
let fixture: Awaited<ReturnType<typeof seedWorkspaceFixture>>;
let createdMessages: string[];
let messageOwners: Map<string, string>;
async function socketAction(event: string, payload: object, token = fixture.alice.token) {
  const socket = io(new URL("/", apiRequestUrl("/")).origin, { auth: { token }, transports: ["websocket"], reconnection: false });
  try {
    await new Promise<void>((resolve, reject) => { socket.once("connect", () => resolve()); socket.once("connect_error", reject); });
    const result = await socket.timeout(5000).emitWithAck(event, payload);
    expect(result.ok, JSON.stringify(result)).toBe(true);
  } finally { socket.disconnect(); }
}
async function message(page: Page, body: string, channelId = fixture.generalChannel.id) {
  const { message } = await requestAsToken(page, fixture.alice.token, `/channels/${channelId}/messages`, { method: "POST", body: { body } });
  createdMessages.push(message.id); messageOwners.set(message.id, fixture.alice.token); return message;
}
async function remind(page: Page, messageId: string, delay = 1200, token = fixture.alice.token) {
  return (await requestAsToken(page, token, "/reminders", { method: "POST", body: { messageId, dueAt: new Date(Date.now() + delay).toISOString() } })).reminder;
}
async function due(page: Page, reminder) {
  await expect.poll(() => Date.now() > new Date(reminder.dueAt).getTime()).toBe(true);
  await page.goto("/reminders"); await expect(page.getByTestId("reminder-alert")).toBeVisible();
}
async function freezeCalendar(page: Page, instant: string) {
  // Simulate the same calendar instant on both sides of the clock boundary;
  // message persistence and scheduling requests still use the real backend.
  await page.clock.setFixedTime(new Date(instant));
  await page.route("**/api/reminders", async route => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), now: instant } });
  });
}
async function clean(page: Page) {
  for (const token of [fixture.alice.token, fixture.bob.token]) {
    for (const item of (await requestAsToken(page, token, "/reminders")).items) await requestAsToken(page, token, `/reminders/${item.id}`, { method: "DELETE" });
  }
}
test.beforeEach(async ({ page }) => { createdMessages = []; messageOwners = new Map(); fixture = await seedWorkspaceFixture(page); await clean(page); });
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "wait" });
  if (!fixture) return;
  await clean(page);
  for (const id of createdMessages) await socketAction("message:delete", { messageId: id }, messageOwners.get(id));
});
for (const viewport of [{ width: 1280, height: 850 }, { width: 375, height: 667 }]) {
  test(`maximum-length Unicode messages have compact, clearly truncated previews at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const prefix = "a".repeat(159) + "👩🏽‍💻" + " https://example.test/";
    const source = await message(page, prefix + "x".repeat(4000 - prefix.length));
    await due(page, await remind(page, source.id));
    const alert = page.getByTestId("reminder-alert");
    const card = alert.locator(".reminder-alert");
    expect(await card.evaluate(node => getComputedStyle(node).borderInlineStartWidth)).toBe("1px");
    await card.screenshot({ path: `../docs/qa/assets/reminder-alert-${viewport.width === 1280 ? "desktop" : "mobile"}.png` });
    await expect(alert.locator('p[role="status"]')).toContainText("…");
    expect((await alert.locator('p[role="status"]').innerText()).isWellFormed()).toBe(true);
    await expect(alert.getByRole("button", { name: "Done", exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    await expect(page.getByTestId("reminder-item").locator("p")).toContainText("…");
    await alert.getByRole("button", { name: "Open message", exact: true }).click();
    await expect(page.getByTestId(`message-${source.id}`)).toContainText("x".repeat(100));
  });
}
test("a long DM name cannot push alert actions out of a phone viewport", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 400 });
  await requestAsToken(page, fixture.alice.token, "/users/me", { method: "PATCH", body: { displayName: "Long name ".repeat(6) + "Name" } });
  try {
    const { channel } = await requestAsToken(page, fixture.alice.token, "/dms", { method: "POST", body: { userId: fixture.alice.id } });
    const source = await message(page, "Review this before the next release. ".repeat(30), channel.id);
    await due(page, await remind(page, source.id));
    for (const name of ["Open message", "Snooze", "Done"]) await expect(page.getByTestId("reminder-alert").getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  } finally { await requestAsToken(page, fixture.alice.token, "/users/me", { method: "PATCH", body: { displayName: fixture.alice.displayName } }); }
});
test("editing and deleting a source message updates an open reminder immediately", async ({ page }) => {
  const source = await message(page, "Original reminder source");
  await due(page, await remind(page, source.id));
  await socketAction("message:edit", { messageId: source.id, body: "Corrected reminder source", attachments: [] });
  await expect(page.getByTestId("reminder-item")).toContainText("Corrected reminder source", { timeout: 4000 });
  await expect(page.getByTestId("reminder-alert")).toContainText("Corrected reminder source", { timeout: 4000 });
  await socketAction("message:delete", { messageId: source.id }); createdMessages = createdMessages.filter(id => id !== source.id);
  await expect(page.getByTestId("reminder-item")).toContainText("Message unavailable", { timeout: 4000 });
  await expect(page.getByTestId("reminder-alert")).not.toContainText("Corrected reminder source");
  await expect(page.getByTestId("reminder-alert").getByRole("button", { name: "Open message", exact: true })).toHaveCount(0);
  await page.getByTestId("reminder-alert").getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("No reminders yet", { exact: true })).toBeVisible();
});
test("losing private-channel access removes source content from a visible reminder", async ({ page, context }) => {
  const { channel } = await requestAsToken(page, fixture.alice.token, "/channels", { method: "POST", body: { name: `reminder-security-${Date.now()}`, type: "private" } });
  await requestAsToken(page, fixture.alice.token, `/channels/${channel.id}/members`, { method: "POST", body: { userId: fixture.bob.id } });
  const source = await message(page, "Private secret reminder", channel.id);
  const reminder = await remind(page, source.id, 1200, fixture.bob.token);
  const bobContext = await context.browser().newContext({ baseURL: process.env.ECHO_E2E_BASE_URL || "http://127.0.0.1:5173" });
  const bob = await bobContext.newPage();
  try {
    await bob.addInitScript(token => localStorage.setItem("echo.token", token), fixture.bob.token);
    await due(bob, reminder);
    await requestAsToken(page, fixture.alice.token, `/channels/${channel.id}/members/${fixture.bob.id}`, { method: "DELETE" });
    await expect(bob.getByTestId("reminder-item")).toContainText("Message unavailable", { timeout: 4000 });
    await expect(bob.getByTestId("reminder-alert")).not.toContainText("Private secret reminder");
    await expect(bob.getByTestId("reminder-alert").getByRole("button", { name: "Open message", exact: true })).toHaveCount(0);
  } finally { await bobContext.close(); }
});

test("an expanded queue keeps the selected reminder stable while opening and dismissing others", async ({ page }) => {
  const sources = await Promise.all([
    message(page, "Queue target: open this thread reply"),
    message(page, "Queue other: dismiss this one"),
    message(page, "Queue active: snooze this reminder"),
  ]);
  const reminders = await Promise.all(sources.map((source, index) => remind(page, source.id, index === 0 ? 3500 : 1200)));
  await due(page, reminders[0]);
  const alert = page.getByTestId("reminder-alert");
  await expect(alert).toContainText("2 more reminders due");
  await alert.getByRole("button", { name: /more reminders due/i }).click();
  const queue = page.locator("#message-reminder-queue");
  await expect(queue).toBeVisible();
  const targetRow = queue.locator(".calendar-reminder-queue-row").filter({ hasText: "Queue target: open this thread reply" });
  await targetRow.locator(".calendar-reminder-queue-open").click();
  await expect(page.getByTestId(`message-${sources[0].id}`)).toBeInViewport();
  expect((await requestAsToken(page, fixture.alice.token, "/reminders")).items).toHaveLength(3);
  await page.getByTestId("rail-reminders").click();
  await expect(page.getByTestId("reminders-header")).toBeVisible();

  // The selected item advances to the next alert. Dismiss the queued item and
  // verify Snooze acts on the currently displayed alert only.
  const updatedAlert = page.getByTestId("reminder-alert");
  await page.locator("#message-reminder-queue .calendar-reminder-queue-row").first().locator(".calendar-reminder-queue-close").click();
  expect((await requestAsToken(page, fixture.alice.token, "/reminders")).items).toHaveLength(3);
  await expect(updatedAlert).not.toContainText("more reminder due");
  await updatedAlert.getByRole("button", { name: "Snooze", exact: true }).click();
  await page.getByRole("button", { name: "In 30 minutes", exact: true }).click();
  await expect.poll(async () => (await requestAsToken(page, fixture.alice.token, "/reminders")).items.filter(item => new Date(item.dueAt).getTime() > Date.now()).length).toBe(1);
  expect((await requestAsToken(page, fixture.alice.token, "/reminders")).items).toHaveLength(3);
});

for (const action of ["snooze", "complete"] as const) {
  test(`a committed ${action} survives a lost response, refresh, and retry`, async ({ page }) => {
    const reminder = await remind(page, fixture.messages.searchHit.id, 1200);
    await due(page, reminder);
    let dropped = false;
    const method = action === "snooze" ? "PATCH" : "DELETE";
    await page.route(`**/api/reminders/${reminder.id}`, async route => {
      if (route.request().method() !== method || dropped) return route.continue();
      dropped = true;
      await route.fetch(); // The server commits the action; only the reply is lost.
      await route.abort("connectionreset");
    });
    if (action === "complete") {
      await page.getByTestId("reminder-alert").getByRole("button", { name: "Done", exact: true }).click();
    } else {
      await page.getByTestId("reminder-alert").getByRole("button", { name: "Snooze", exact: true }).click();
      await page.getByRole("button", { name: "In 30 minutes", exact: true }).click();
    }
    await expect.poll(() => dropped).toBe(true);
    await page.reload();
    if (action === "complete") {
      await expect(page.getByText("No reminders yet", { exact: true })).toBeVisible();
      await expect(page.getByTestId("reminder-alert")).toHaveCount(0);
      await expect.poll(async () => (await requestAsToken(page, fixture.alice.token, "/reminders")).items.length).toBe(0);
    } else {
      await expect(page.getByRole("heading", { name: "Upcoming (1)", exact: true })).toBeVisible();
      const active = (await requestAsToken(page, fixture.alice.token, "/reminders")).items;
      expect(active).toHaveLength(1);
      expect(new Date(active[0].dueAt).getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);
      await page.getByTestId("reminder-item").getByRole("button", { name: "Reschedule", exact: true }).click();
      await page.getByRole("button", { name: "Tomorrow at 9:00", exact: true }).click();
      await expect.poll(async () => (await requestAsToken(page, fixture.alice.token, "/reminders")).items.length).toBe(1);
    }
  });
}

test("a completed reminder in one tab cannot be restored by a stale snooze action in another", async ({ page, context }) => {
  const reminder = await remind(page, fixture.messages.searchHit.id, 3600_000);
  const secondContext = await context.browser().newContext({ baseURL: process.env.ECHO_E2E_BASE_URL || "http://127.0.0.1:5173" });
  const second = await secondContext.newPage();
  try {
    await second.addInitScript(token => localStorage.setItem("echo.token", token), fixture.alice.token);
    await page.goto("/reminders");
    await second.goto("/reminders");
    await second.getByTestId("reminder-item").getByRole("button", { name: "Reschedule", exact: true }).click();
    await page.getByTestId("reminder-item").getByRole("button", { name: "Cancel reminder", exact: true }).click();
    await expect(page.getByText("No reminders yet", { exact: true })).toBeVisible();

    // Hold the second tab's snooze request until after completion has committed.
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let requestStarted!: () => void;
    const started = new Promise<void>(resolve => { requestStarted = resolve; });
    await second.route(`**/api/reminders/${reminder.id}`, async route => {
      if (route.request().method() !== "PATCH") return route.continue();
      requestStarted(); await gate; await route.continue();
    });
    await second.getByRole("button", { name: "Tomorrow at 9:00", exact: true }).click();
    await started;
    release();
    await expect.poll(async () => (await requestAsToken(page, fixture.alice.token, "/reminders")).items.length).toBe(0);
    await second.reload();
    await expect(second.getByText("No reminders yet", { exact: true })).toBeVisible();
    await expect(second.getByTestId("reminder-alert")).toHaveCount(0);
  } finally { await secondContext.close(); }
});

for (const action of ["snooze", "complete"]) {
  test(`a delayed alert claim cannot resurrect a reminder after ${action}`, async ({ page }) => {
    const reminder = await remind(page, fixture.messages.searchHit.id);
    let release; const gate = new Promise<void>(resolve => { release = resolve; });
    let claimed; const received = new Promise<void>(resolve => { claimed = resolve; });
    await page.route("**/api/reminders/*/notify", async route => { const response = await route.fetch(); claimed(); await gate; await route.fulfill({ response }); });
    try {
      await expect.poll(() => Date.now() > new Date(reminder.dueAt).getTime()).toBe(true);
      await page.goto("/reminders"); await received;
      if (action === "snooze") {
        await requestAsToken(page, fixture.alice.token, `/reminders/${reminder.id}`, { method: "PATCH", body: { dueAt: new Date(Date.now() + 3600_000).toISOString() } });
        await expect(page.getByRole("heading", { name: "Upcoming (1)", exact: true })).toBeVisible();
      } else {
        await requestAsToken(page, fixture.alice.token, `/reminders/${reminder.id}`, { method: "DELETE" });
        await expect(page.getByText("No reminders yet", { exact: true })).toBeVisible();
      }
      const response = page.waitForResponse(response => response.url().endsWith("/notify")); release(); await response;
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await expect(page.getByTestId("reminder-alert")).toHaveCount(0);
    } finally { release(); }
  });
}
for (const recovery of ["refetch", "reload"]) {
test(`losing a successful claim response recovers after ${recovery}`, async ({ page }) => {
  const reminder = await remind(page, fixture.messages.searchHit.id); let drop = true;
  await page.route("**/api/reminders/*/notify", async route => {
    if (!drop) return route.continue(); drop = false;
    await route.fetch(); // Commit the claim, then lose its response on the network.
    await route.abort("connectionreset");
  });
  await expect.poll(() => Date.now() > new Date(reminder.dueAt).getTime()).toBe(true); await page.goto("/reminders");
  await expect.poll(() => drop).toBe(false);
  if (recovery === "reload") await page.reload();
  else await page.evaluate(() => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); });
  await expect(page.getByTestId("reminder-alert")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Dismiss notification", exact: true }).click(); await page.reload();
  await expect(page.getByTestId("reminder-item")).toHaveCount(1); await expect(page.getByTestId("reminder-alert")).toHaveCount(0);
});
}

for (const action of ["create", "snooze", "complete"]) {
  test(`a failed ${action} action keeps the reminder recoverable and can be retried`, async ({ page }) => {
    let failed = false;
    if (action === "create") {
      await page.goto(`/channels/${fixture.generalChannel.id}?message=${fixture.messages.searchHit.id}`);
      await page.getByTestId(`message-${fixture.messages.searchHit.id}`).hover(); await page.getByTestId(`message-${fixture.messages.searchHit.id}-more`).click();
      await page.getByRole("menuitem", { name: "Remind me", exact: true }).click();
    } else {
      await due(page, await remind(page, fixture.messages.searchHit.id)); await page.getByRole("button", { name: "Dismiss notification", exact: true }).click();
      if (action === "snooze") await page.getByTestId("reminder-item").getByRole("button", { name: "Snooze", exact: true }).click();
    }
    const method = action === "create" ? "POST" : action === "snooze" ? "PATCH" : "DELETE";
    await page.route("**/api/reminders{,/*}", async route => {
      if (route.request().method() !== method || failed) return route.continue(); failed = true;
      return route.fulfill({ status: 503, json: { error: "QA temporary service failure" } });
    });
    const button = action === "complete" ? page.getByTestId("reminder-item").getByRole("button", { name: "Done", exact: true }) : page.getByRole("button", { name: "In 30 minutes", exact: true });
    await button.click(); await expect.poll(() => failed).toBe(true); await expect(page.getByRole("alert")).toBeVisible();
    expect((await requestAsToken(page, fixture.alice.token, "/reminders")).items).toHaveLength(action === "create" ? 0 : 1);
    await button.click();
    if (action === "complete") await expect(page.getByText("No reminders yet", { exact: true })).toBeVisible();
    else { await expect(page.getByTestId("reminder-dialog")).toHaveCount(0); await page.goto("/reminders"); await expect(page.getByRole("heading", { name: "Upcoming (1)", exact: true })).toBeVisible(); }
  });
}
test("concurrent scheduling requests create only one personal reminder", async ({ page }) => {
  const responses = await Promise.all(Array.from({ length: 12 }, () => remind(page, fixture.messages.searchHit.id, 3600_000)));
  expect(new Set(responses.map(reminder => reminder.id)).size).toBe(1);
  expect((await requestAsToken(page, fixture.alice.token, "/reminders")).items).toHaveLength(1);
  expect((await requestAsToken(page, fixture.bob.token, "/reminders")).items).toHaveLength(0);
  await page.goto("/reminders"); await expect(page.getByTestId("reminder-item")).toHaveCount(1);
});
for (const [name, instant, expected] of [
  ["spring forward", "2027-03-14T04:30:00Z", "2027-03-14T13:00:00.000Z"],
  ["fall back", "2027-11-07T03:30:00Z", "2027-11-07T14:00:00.000Z"],
]) {
  test(`tomorrow means local 09:00 across ${name}`, async ({ page, context }) => {
    const zone = await context.browser().newContext({ baseURL: process.env.ECHO_E2E_BASE_URL || "http://127.0.0.1:5173", timezoneId: "America/New_York" }); const local = await zone.newPage();
    try {
      await local.addInitScript(token => localStorage.setItem("echo.token", token), fixture.alice.token); await freezeCalendar(local, instant);
      await local.goto(`/channels/${fixture.generalChannel.id}?message=${fixture.messages.searchHit.id}`);
      await local.getByTestId(`message-${fixture.messages.searchHit.id}`).hover(); await local.getByTestId(`message-${fixture.messages.searchHit.id}-more`).click();
      await local.getByRole("menuitem", { name: "Remind me", exact: true }).click(); await local.getByRole("button", { name: "Tomorrow at 9:00", exact: true }).click();
      await expect(local.getByTestId("reminder-dialog")).toHaveCount(0);
      expect((await requestAsToken(page, fixture.alice.token, "/reminders")).items[0].dueAt).toBe(expected);
    } finally { await local.unrouteAll({ behavior: "ignoreErrors" }); await zone.close(); }
  });
}

test("a burst of overdue reminders keeps every item and advances the entire queue", async ({ page }) => {
  test.setTimeout(60_000);
  const sources = [];
  for (let index = 0; index < 12; index++) sources.push(await message(page, `Backlog follow-up ${index + 1}`));
  const dueAt = new Date(Date.now() + 3000).toISOString();
  await Promise.all(sources.map(source => requestAsToken(page, fixture.alice.token, "/reminders", { method: "POST", body: { messageId: source.id, dueAt } })));
  await expect.poll(() => Date.now() > new Date(dueAt).getTime()).toBe(true);
  await page.goto("/reminders");
  const alert = page.getByTestId("reminder-alert");
  await expect(alert).toContainText("11 more reminders due");
  const seen = new Set();
  for (let remaining = 12; remaining > 0; remaining--) {
    if (remaining > 1) await expect(alert).toContainText(`${remaining - 1} more reminders due`);
    const text = await alert.locator('p[role="status"]').innerText();
    expect(seen.has(text)).toBe(false); seen.add(text);
    await alert.getByRole("button", { name: "Dismiss notification", exact: true }).click();
  }
  await expect(alert).toHaveCount(0);
  await expect(page.getByTestId("reminder-item")).toHaveCount(12);
  await expect(page.getByTestId("rail-badge-reminders")).toHaveText("12");
  await page.reload();
  await expect(page.getByTestId("reminder-item")).toHaveCount(12);
  await expect(alert).toHaveCount(0);
});

test("a failed initial reminder load can be retried without losing saved reminders", async ({ page }) => {
  await remind(page, fixture.messages.searchHit.id, 3600_000);
  let failing = true;
  await page.route("**/api/reminders", route => route.request().method() === "GET" && failing
    ? route.fulfill({ status: 503, json: { error: "QA unavailable" } }) : route.continue());
  await page.goto("/reminders");
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible({ timeout: 15_000 });
  failing = false;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByTestId("reminder-item")).toContainText(fixture.messages.searchHit.body);
});

test("canceling reminder creation leaves no server reminder", async ({ page }) => {
  await page.goto(`/channels/${fixture.generalChannel.id}?message=${fixture.messages.searchHit.id}`);
  await page.getByTestId(`message-${fixture.messages.searchHit.id}`).hover();
  await page.getByTestId(`message-${fixture.messages.searchHit.id}-more`).click();
  await page.getByRole("menuitem", { name: "Remind me", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect((await requestAsToken(page, fixture.alice.token, "/reminders")).items).toEqual([]);
});

test("source markup is displayed as text in a reminder instead of executing", async ({ page }) => {
  const source = await message(page, '<img src=x onerror="window.reminderInjected=true"> **Review** [logs](https://example.test)');
  await due(page, await remind(page, source.id));
  const alert = page.getByTestId("reminder-alert");
  await expect(alert).toContainText("Review logs");
  await expect(alert.locator("img, script")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).reminderInjected)).toBeUndefined();
});

test("nonexistent local times during daylight-saving changes are rejected", async ({ page, context }) => {
  const zone = await context.browser().newContext({ baseURL: process.env.ECHO_E2E_BASE_URL || "http://127.0.0.1:5173", timezoneId: "America/New_York" });
  const local = await zone.newPage();
  try {
    await local.addInitScript(token => localStorage.setItem("echo.token", token), fixture.alice.token);
    await freezeCalendar(local, "2027-03-14T04:30:00Z");
    await local.goto(`/channels/${fixture.generalChannel.id}?message=${fixture.messages.searchHit.id}`);
    await local.getByTestId(`message-${fixture.messages.searchHit.id}`).hover();
    await local.getByTestId(`message-${fixture.messages.searchHit.id}-more`).click();
    await local.getByRole("menuitem", { name: "Remind me", exact: true }).click();
    await local.getByLabel("Custom date and time", { exact: true }).fill("2027-03-14T02:30");
    await local.getByRole("button", { name: "Set reminder", exact: true }).click();
    await expect(local.getByRole("alert")).toContainText("does not exist");
    expect((await requestAsToken(page, fixture.alice.token, "/reminders")).items).toEqual([]);
    await local.getByLabel("Custom date and time", { exact: true }).fill("2027-03-14T03:30");
    await local.getByRole("button", { name: "Set reminder", exact: true }).click();
    await expect(local.getByTestId("reminder-dialog")).toHaveCount(0);
    expect((await requestAsToken(page, fixture.alice.token, "/reminders")).items[0].dueAt).toBe("2027-03-14T07:30:00.000Z");
    } finally { await local.unrouteAll({ behavior: "ignoreErrors" }); await zone.close(); }
});

test("Undo cannot delete a schedule changed by another tab", async ({ page }) => {
  await page.goto(`/channels/${fixture.generalChannel.id}?message=${fixture.messages.searchHit.id}`);
  await page.getByTestId(`message-${fixture.messages.searchHit.id}`).hover();
  await page.getByTestId(`message-${fixture.messages.searchHit.id}-more`).click();
  await page.getByRole("menuitem", { name: "Remind me", exact: true }).click();
  await page.getByRole("button", { name: "In 30 minutes", exact: true }).click();
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeVisible();
  const reminder = (await requestAsToken(page, fixture.alice.token, "/reminders")).items[0];
  const dueAt = new Date(Date.now() + 24 * 3600_000).toISOString();
  await requestAsToken(page, fixture.alice.token, `/reminders/${reminder.id}`, { method: "PATCH", body: { dueAt } });
  await undo.click();
  await expect(page.getByRole("alert")).toContainText("newer reminder has been kept");
  const items = (await requestAsToken(page, fixture.alice.token, "/reminders")).items;
  expect(items).toHaveLength(1); expect(items[0].dueAt).toBe(dueAt);
});

test("reminders work without secure-context randomUUID or writable session storage", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(crypto, "randomUUID", { value: undefined });
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith("echo.reminder-claims")) throw new DOMException("Quota exceeded", "QuotaExceededError");
      return setItem.call(this, key, value);
    };
  });
  await due(page, await remind(page, fixture.messages.searchHit.id));
  await page.getByTestId("reminder-alert").getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("No reminders yet", { exact: true })).toBeVisible();
});

test("attachment-only reminders show a useful preview and open the attachment message", async ({ page }) => {
  const { attachments } = await uploadAsToken(page, fixture.alice.token, { name: "qa-reminder.txt", mimeType: "text/plain", buffer: Buffer.from("Reminder QA file") });
  const { message: source } = await requestAsToken(page, fixture.alice.token, `/channels/${fixture.generalChannel.id}/messages`, { method: "POST", body: { body: "", attachments } });
  createdMessages.push(source.id);
  await due(page, await remind(page, source.id));
  await expect(page.getByTestId("reminder-alert")).toContainText("Message with an attachment");
  await expect(page.getByTestId("reminder-item")).toContainText("Message with an attachment");
  await page.getByTestId("reminder-alert").getByRole("button", { name: "Open message", exact: true }).click();
  await expect(page.getByTestId(`message-${source.id}`)).toContainText("qa-reminder.txt");
});

for (const clock of ["2000-01-01T12:00:00Z", "2030-01-01T12:00:00Z"]) {
  test(`due reminders use server time when the device clock is ${clock.slice(0, 4)}`, async ({ page }) => {
    const reminder = await remind(page, fixture.messages.searchHit.id);
    await page.clock.setFixedTime(new Date(clock));
    await due(page, reminder);
    await expect(page.getByRole("heading", { name: "Due (1)", exact: true })).toBeVisible();
    await expect(page.getByTestId("rail-badge-reminders")).toHaveText("1");
    await page.getByTestId("reminder-alert").getByRole("button", { name: "Done", exact: true }).click();
    await expect(page.getByText("No reminders yet", { exact: true })).toBeVisible();
  });
}

test("In 30 minutes is relative to the server even when the device clock is years ahead", async ({ page }) => {
  const serverTime = Date.parse((await requestAsToken(page, fixture.alice.token, "/reminders")).now);
  await page.clock.setFixedTime(new Date("2030-01-01T12:00:00Z"));
  await page.goto(`/channels/${fixture.generalChannel.id}?message=${fixture.messages.searchHit.id}`);
  await page.getByTestId(`message-${fixture.messages.searchHit.id}`).hover();
  await page.getByTestId(`message-${fixture.messages.searchHit.id}-more`).click();
  await page.getByRole("menuitem", { name: "Remind me", exact: true }).click();
  await page.getByRole("button", { name: "In 30 minutes", exact: true }).click();
  await expect(page.getByTestId("reminder-dialog")).toHaveCount(0);
  const scheduled = Date.parse((await requestAsToken(page, fixture.alice.token, "/reminders")).items[0].dueAt);
  expect(scheduled - serverTime).toBeGreaterThanOrEqual(30 * 60_000);
  expect(scheduled - serverTime).toBeLessThan(30 * 60_000 + 10_000);
});

test("scheduling waits for server time when the reminder list loads slowly", async ({ page }) => {
  let release; const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/reminders", async route => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch(); await gate; await route.fulfill({ response });
  });
  try {
    await page.clock.setFixedTime(new Date("2030-01-01T12:00:00Z"));
    await page.goto(`/channels/${fixture.generalChannel.id}?message=${fixture.messages.searchHit.id}`);
    await page.getByTestId(`message-${fixture.messages.searchHit.id}`).hover();
    await page.getByTestId(`message-${fixture.messages.searchHit.id}-more`).click();
    await page.getByRole("menuitem", { name: "Remind me", exact: true }).click();
    const preset = page.getByRole("button", { name: "In 30 minutes", exact: true });
    await expect(preset).toBeDisabled();
    const serverTime = Date.parse((await requestAsToken(page, fixture.alice.token, "/reminders")).now);
    release(); await expect(preset).toBeEnabled(); await preset.click();
    await expect(page.getByTestId("reminder-dialog")).toHaveCount(0);
    const dueAt = Date.parse((await requestAsToken(page, fixture.alice.token, "/reminders")).items[0].dueAt);
    expect(Math.abs(dueAt - serverTime - 30 * 60_000)).toBeLessThan(10_000);
  } finally { release(); }
});
