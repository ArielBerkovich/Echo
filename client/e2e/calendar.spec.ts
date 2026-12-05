import { expect, test } from "@playwright/test";
import { requestAsToken, seedWorkspaceFixture } from "./helpers.js";

const day = "2030-01-09";
const range = `start=2030-01-07T00:00:00Z&end=2030-01-14T00:00:00Z&firstDay=2030-01-07&endDay=2030-01-14`;
const event = {
  title: "Calendar QA review", description: "Private calendar notes", room: "Orchid",
  startsAt: `${day}T10:00:00Z`, endsAt: `${day}T11:30:00Z`, guestIds: [],
};

test("recurrence, privacy, RSVP, competing edits and cancellation", async ({ page }) => {
  const { alice, bob } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const { meeting } = await requestAsToken(page, alice.token, endpoint, {
    method: "POST", body: { ...event, repeat: { frequency: "daily", count: 3 } },
  });
  try {
    const own = await requestAsToken(page, alice.token, `${endpoint}?${range}`);
    const series = own.meetings.filter(item => item.seriesId === meeting.seriesId);
    expect(series).toHaveLength(3);
    const overlay = await requestAsToken(page, bob.token, `${endpoint}?${range}&person=${alice.id}`);
    expect(overlay.meetings.some(item => item.id === meeting.id)).toBe(false);
    expect(overlay.busy).toContainEqual({ start: "2030-01-09T10:00:00.000Z", end: "2030-01-09T11:30:00.000Z" });

    const { meeting: invited } = await requestAsToken(page, alice.token, `${endpoint}/${meeting.id}`, {
      method: "PATCH", body: { ...event, guestIds: [bob.id], revision: meeting.revision },
    });
    const { meeting: accepted } = await requestAsToken(page, bob.token, `${endpoint}/${meeting.id}/rsvp`, {
      method: "PUT", body: { status: "accepted" },
    });
    expect(accepted.guests).toContainEqual({ userId: bob.id, status: "accepted" });
    expect(accepted.revision).toBeGreaterThan(invited.revision);

    const conflictingEdits = await Promise.all([12, 14].map(hour =>
      page.request.patch(`/api${endpoint}/${meeting.id}/time`, {
        headers: { Authorization: `Bearer ${alice.token}` },
        data: { revision: accepted.revision, startsAt: `${day}T${hour}:00:00Z`, endsAt: `${day}T${hour}:30:00Z` },
      })));
    expect(conflictingEdits.map(response => response.status()).sort()).toEqual([200, 409]);
  } finally {
    await requestAsToken(page, alice.token, `${endpoint}/${meeting.id}?scope=series`, { method: "DELETE" });
  }
  const after = await requestAsToken(page, alice.token, `${endpoint}?${range}`);
  expect(after.meetings.some(item => item.seriesId === meeting.seriesId)).toBe(false);
});

test("week groups excess collisions and can add a group to guests", async ({ page }) => {
  const { alice, bob, suffix } = await seedWorkspaceFixture(page);
  const titles = ["Design sync", "Release planning", "Customer call"];
  const created: string[] = [];
  const { group } = await requestAsToken(page, alice.token, "/groups", {
    method: "POST", body: { name: `Calendar QA ${suffix.slice(-12)}`, memberIds: [bob.id] },
  });
  try {
    for (const title of titles) {
      const { meeting } = await requestAsToken(page, alice.token, "/calendar/meetings", {
        method: "POST", body: { ...event, title },
      });
      created.push(meeting.id);
    }
    await page.clock.setFixedTime(new Date(`${day}T09:00:00Z`));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/calendar");
    await page.getByRole("button", { name: "Week", exact: true }).click();
    const agenda = page.locator("#echo-calendar-agenda");
    const toggleAgenda = page.getByRole("button", { name: "Events", exact: true });
    await expect(agenda).toBeHidden();
    await toggleAgenda.click();
    await expect(agenda).toBeVisible();
    await toggleAgenda.click();
    await expect(agenda).toBeHidden();
    const calendar = page.locator(".echo-calendar-month, .echo-full-week").first();
    const originalWidth = (await calendar.boundingBox())!.width;
    await page.getByRole("button", { name: "Expand calendar" }).click();
    await expect(page.locator(".echo-calendar-navigation")).toBeHidden();
    expect((await calendar.boundingBox())!.width).toBeGreaterThan(originalWidth);
    await page.getByRole("button", { name: "Show calendar panels" }).click();
    await expect(page.locator(".echo-calendar-navigation")).toBeVisible();
    const cards = page.locator(".echo-full-week-event-copy").filter({ hasText: /Design sync|Release planning|Customer call/ });
    await expect(cards).toHaveCount(2);
    const bounds = await cards.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()).sort((a, b) => a.left - b.left));
    expect(bounds.every((rect, i) => i === 0 || rect.left >= bounds[i - 1].right - 1)).toBe(true);
    const more = page.locator(".echo-full-week").getByText("+1", { exact: true });
    await more.click();
    await expect(cards).toHaveCount(3);
    await page.keyboard.press("Escape");
    await expect(cards).toHaveCount(2);
    await page.getByRole("button", { name: "Create event", exact: true }).click();
    const navZ = await page.locator(".workspace-search-navigation").evaluate(node => Number(getComputedStyle(node).zIndex));
    const overlayZ = await page.locator(".modal-backdrop").first().evaluate(node => Number(getComputedStyle(node).zIndex));
    expect(navZ).toBeLessThan(overlayZ);
    await page.getByRole("textbox", { name: "Title", exact: true }).fill("QA group invitation");
    await page.getByRole("tab", { name: "Guests", exact: true }).click();
    await page.getByRole("button", { name: "Invite a group" }).click();
    await page.getByRole("combobox", { name: "Invite a group" }).selectOption(group.id);
    await expect(page.getByRole("tabpanel")).toContainText(bob.displayName);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const inbox = await requestAsToken(page, bob.token, "/calendar/inbox");
    const invite = inbox.pending.find(item => item.title === "QA group invitation");
    expect(invite).toBeDefined();
    created.push(invite.id);
    expect(invite.guests.filter(guest => guest.userId === bob.id)).toHaveLength(1);

    await page.setViewportSize({ width: 390, height: 700 });
    await expect(cards.first()).toBeVisible();
    const grid = page.locator(".echo-full-week");
    await expect(grid).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  } finally {
    for (const id of created) {
      await requestAsToken(page, alice.token, `/calendar/meetings/${id}`, { method: "DELETE" });
    }
    await requestAsToken(page, alice.token, `/groups/${group.id}`, { method: "DELETE" });
  }
});

test("same-time calendar reminders queue together and open the selected event", async ({ page }) => {
  const { alice, suffix } = await seedWorkspaceFixture(page);
  const startsAt = new Date(Date.now() + 5 * 60_000).toISOString();
  const endsAt = new Date(Date.parse(startsAt) + 30 * 60_000).toISOString();
  const titles = [`Collision one ${suffix}`, `Collision two ${suffix}`];
  for (const title of titles) {
    await requestAsToken(page, alice.token, "/calendar/meetings", {
      method: "POST", body: { title, description: "QA notification collision", startsAt, endsAt, guestIds: [], room: "QA room" },
    });
  }
  await requestAsToken(page, alice.token, "/users/notification-settings", {
    method: "PUT", body: { calendarReminders: true },
  });
  await page.addInitScript(() => {
    const target = window as any;
    target.nativeNotifications = [];
    target.echoDesktopNotifications = {
      onNotificationClick() {},
      showNotification: notification => { target.nativeNotifications.push(notification); return "native-test"; },
    };
    document.hasFocus = () => true;
    localStorage.setItem("echo.notify", "on");
  });
  await page.addInitScript(token => localStorage.setItem("echo.token", token), alice.token);
  await page.goto("/calendar");

  const alerts = page.locator(".calendar-reminder-alerts");
  await expect(alerts).toContainText("1 more reminder due");
  await expect(alerts).toContainText("starting in 5 minutes");
  await expect.poll(() => page.evaluate(() => (window as any).nativeNotifications.length)).toBe(0);
    await alerts.getByRole("button", { name: "1 more reminder due", exact: true }).click();
  const queuedEvent = page.locator("#calendar-reminder-queue").getByRole("button").filter({ hasText: titles[1] });
  await expect(queuedEvent).toBeVisible();
  await queuedEvent.click();
  await expect(page.getByRole("dialog", { name: titles[1] })).toBeVisible();
  await expect(alerts).toContainText(titles[0]);
  await expect(alerts).not.toContainText(titles[1]);
});

test("past invitations and notices disappear while future invitations remain", async ({ page }) => {
  const { alice, bob } = await seedWorkspaceFixture(page);
  const created: string[] = [];
  try {
    const { meeting: past } = await requestAsToken(page, alice.token, "/calendar/meetings", {
      method: "POST", body: { ...event, title: "Past invitation QA", guestIds: [bob.id],
        startsAt: "2020-01-09T10:00:00Z", endsAt: "2020-01-09T11:00:00Z" },
    });
    created.push(past.id);
    await requestAsToken(page, alice.token, `/calendar/meetings/${past.id}`, {
      method: "PATCH", body: { ...event, title: "Past invitation updated QA", guestIds: [bob.id],
        startsAt: "2020-01-09T10:00:00Z", endsAt: "2020-01-09T11:00:00Z", revision: past.revision },
    });
    const { meeting: future } = await requestAsToken(page, alice.token, "/calendar/meetings", {
      method: "POST", body: { ...event, title: "Future invitation QA", guestIds: [bob.id] },
    });
    created.push(future.id);
    const inbox = await requestAsToken(page, bob.token, "/calendar/inbox");
    expect(inbox.pending.map(item => item.id)).toContain(future.id);
    expect(inbox.pending.map(item => item.id)).not.toContain(past.id);
    expect(inbox.updates.some(item => item.title.includes("Past invitation"))).toBe(false);
  } finally {
    for (const id of created) await requestAsToken(page, alice.token, `/calendar/meetings/${id}`, { method: "DELETE" });
  }
});

test("a recurring invitation can be accepted or declined for the entire daily series", async ({ page }) => {
  const { alice, bob } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const { meeting } = await requestAsToken(page, alice.token, endpoint, {
    method: "POST", body: { ...event, guestIds: [bob.id], repeat: { frequency: "daily", count: 3 } },
  });
  try {
    const inbox = await requestAsToken(page, bob.token, "/calendar/inbox");
    const invite = inbox.pending.find(item => item.seriesId === meeting.seriesId);
    expect(invite?.pendingCount).toBe(3);

    await requestAsToken(page, bob.token, `${endpoint}/${meeting.id}/rsvp`, {
      method: "PUT", body: { status: "accepted", scope: "series" },
    });
    let series = (await requestAsToken(page, bob.token, `${endpoint}?${range}`)).meetings
      .filter(item => item.seriesId === meeting.seriesId);
    expect(series).toHaveLength(3);
    expect(series.every(item => item.guests.find(guest => guest.userId === bob.id)?.status === "accepted")).toBe(true);

    await requestAsToken(page, bob.token, `${endpoint}/${meeting.id}/rsvp`, {
      method: "PUT", body: { status: "declined", scope: "series" },
    });
    series = (await requestAsToken(page, bob.token, `${endpoint}?${range}`)).meetings
      .filter(item => item.seriesId === meeting.seriesId);
    expect(series.every(item => item.guests.find(guest => guest.userId === bob.id)?.status === "declined")).toBe(true);
  } finally {
    await requestAsToken(page, alice.token, `${endpoint}/${meeting.id}?scope=series`, { method: "DELETE" });
  }
});

test("workspace all-day events respect the exclusive end date and reject invalid input", async ({ page }) => {
  const { alice, bob } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const input = {
    ...event,
    title: "Workspace planning",
    visibility: "workspace",
    allDayStart: day,
    allDayEnd: "2030-01-11",
    timeZone: "UTC",
  };
  const { meeting } = await requestAsToken(page, alice.token, endpoint, { method: "POST", body: input });
  try {
    const visible = await requestAsToken(page, bob.token, `${endpoint}?${range}`);
    expect(visible.meetings.find(item => item.id === meeting.id)).toMatchObject({
      title: input.title, allDayStart: day, allDayEnd: input.allDayEnd, guests: [],
    });
    const afterEnd = await requestAsToken(page, bob.token,
      `${endpoint}?start=2030-01-11T00:00:00Z&end=2030-01-12T00:00:00Z&firstDay=2030-01-11&endDay=2030-01-12`);
    expect(afterEnd.meetings.some(item => item.id === meeting.id)).toBe(false);

    for (const invalid of [
      { ...event, endsAt: event.startsAt },
      { ...input, allDayEnd: day },
      { ...event, guestIds: Array(51).fill(bob.id) },
    ]) {
      const response = await page.request.post(`/api${endpoint}`, {
        headers: { Authorization: `Bearer ${alice.token}` }, data: invalid,
      });
      expect(response.status()).toBe(400);
    }
  } finally {
    await requestAsToken(page, alice.token, `${endpoint}/${meeting.id}`, { method: "DELETE" });
  }
});
