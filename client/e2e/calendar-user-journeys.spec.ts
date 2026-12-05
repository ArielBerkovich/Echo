import { expect, test } from "@playwright/test";
import { requestAsToken, seedWorkspaceFixture } from "./helpers.js";

const period = "start=2030-01-07T00:00:00Z&end=2030-01-16T00:00:00Z&firstDay=2030-01-07&endDay=2030-01-16";

function meetingInput(title: string, startsAt: string, endsAt: string, extra = {}) {
  return { title, description: "Calendar QA details", room: "QA room", startsAt, endsAt, guestIds: [], ...extra };
}

test("event creation validates the form, saves, and opens day-first dates", async ({ page }) => {
  const { alice, suffix } = await seedWorkspaceFixture(page);
  const title = `UI-created event ${suffix}`;
  let createdId: string | undefined;
  await page.clock.setFixedTime(new Date("2030-01-09T08:00:00Z"));
  await page.addInitScript(token => localStorage.setItem("echo.token", token), alice.token);
  try {
    await page.goto("/calendar");
    await page.getByRole("button", { name: "Create event", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    expect(await dialog.getByRole("textbox", { name: "Title", exact: true }).evaluate(input => input.validity.valueMissing)).toBe(true);

    await dialog.getByRole("textbox", { name: "Title", exact: true }).fill(title);
    const times = dialog.locator('input[type="datetime-local"]');
    await times.nth(0).fill("2030-01-09T11:00");
    await times.nth(1).fill("2030-01-09T10:30");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("Choose an end time after the start");

    await times.nth(1).fill("2030-01-09T11:30");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("Event created", { exact: true })).toBeVisible();
    const response = await requestAsToken(page, alice.token, `/calendar/meetings?${period}`);
    const created = response.meetings.find(item => item.title === title);
    expect(created).toBeDefined();
    createdId = created.id;

    const eventCard = page.locator(".echo-calendar-event-meeting").filter({ hasText: title });
    await expect(eventCard).toBeVisible();
    await eventCard.click();
    const details = page.getByRole("dialog");
    await expect(details).toBeVisible();
    await expect(details).toContainText("09/01/2030");
    await expect(details).toContainText("11:00");
  } finally {
    if (createdId) await requestAsToken(page, alice.token, `/calendar/meetings/${createdId}`, { method: "DELETE" });
  }
});

test("mobile invitation dialog keeps reply actions in one row and saves all three replies", async ({ page }) => {
  const { alice, bob, suffix } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const titles = ["Accept", "Maybe", "Decline"].map(label => `${label} journey ${suffix}`);
  const ids: string[] = [];
  try {
    for (const title of titles) {
      const { meeting } = await requestAsToken(page, alice.token, endpoint, {
        method: "POST", body: meetingInput(title, "2030-01-09T12:00:00Z", "2030-01-09T13:00:00Z", { guestIds: [bob.id] }),
      });
      ids.push(meeting.id);
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await page.addInitScript(token => localStorage.setItem("echo.token", token), bob.token);
    await page.goto("/calendar");
    await page.getByRole("button", { name: "Invitations", exact: true }).click();
    const rows = page.locator(".echo-calendar-invitation-item");
    await expect(rows).toHaveCount(3);

    const actions = rows.first().locator(".echo-calendar-invitation-actions > button");
    const boxes = await actions.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
    expect(boxes).toHaveLength(3);
    expect(Math.max(...boxes.map(box => box.y)) - Math.min(...boxes.map(box => box.y))).toBeLessThan(2);
    expect(boxes.every(box => box.x >= 0 && box.right <= 375)).toBe(true);

    for (const [title, reply] of [[titles[0], "Accept"], [titles[1], "Maybe"], [titles[2], "Decline"]]) {
      const row = rows.filter({ hasText: title });
      await row.getByRole("button", { name: reply, exact: true }).click();
      await expect(row).toHaveCount(0);
    }
    await expect(rows).toHaveCount(0);
    const saved = await requestAsToken(page, alice.token, `${endpoint}?${period}`);
    expect(ids.map(id => saved.meetings.find(item => item.id === id)?.guests.find(guest => guest.userId === bob.id)?.status))
      .toEqual(["accepted", "tentative", "declined"]);
  } finally {
    for (const id of ids) await requestAsToken(page, alice.token, `${endpoint}/${id}`, { method: "DELETE" }).catch(() => {});
  }
});

test("editing one occurrence and then following occurrences preserves the rest of a daily series", async ({ page }) => {
  const { alice } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const originalTitle = `Daily planning ${Date.now()}`;
  const { meeting } = await requestAsToken(page, alice.token, endpoint, {
    method: "POST", body: { ...meetingInput(originalTitle, "2030-01-09T10:00:00Z", "2030-01-09T11:00:00Z"), repeat: { frequency: "daily", count: 4 } },
  });
  try {
    let series = (await requestAsToken(page, alice.token, `${endpoint}?${period}`)).meetings
      .filter(item => item.seriesId === meeting.seriesId).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    expect(series).toHaveLength(4);

    const oneOccurrence = series[1];
    await requestAsToken(page, alice.token, `${endpoint}/${oneOccurrence.id}`, {
      method: "PATCH", body: { ...meetingInput("Move just Tuesday", "2030-01-10T12:00:00Z", "2030-01-10T13:00:00Z"), revision: oneOccurrence.revision, scope: "occurrence" },
    });
    series = (await requestAsToken(page, alice.token, `${endpoint}?${period}`)).meetings
      .filter(item => item.seriesId === meeting.seriesId).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    expect(series.map(item => item.title)).toEqual([originalTitle, "Move just Tuesday", originalTitle, originalTitle]);
    expect(series[1].seriesException).toBe(true);
    expect(series[1].startsAt).toBe("2030-01-10T12:00:00.000Z");

    const third = series[2];
    await requestAsToken(page, alice.token, `${endpoint}/${third.id}`, {
      method: "PATCH", body: { ...meetingInput("Later meetings", "2030-01-11T13:00:00Z", "2030-01-11T14:00:00Z"), revision: third.revision, scope: "following" },
    });
    series = (await requestAsToken(page, alice.token, `${endpoint}?${period}`)).meetings
      .filter(item => item.seriesId === meeting.seriesId).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    expect(series.map(item => item.title)).toEqual([originalTitle, "Move just Tuesday", "Later meetings", "Later meetings"]);
    expect(series.slice(2).map(item => item.startsAt)).toEqual(["2030-01-11T13:00:00.000Z", "2030-01-12T13:00:00.000Z"]);
  } finally {
    await requestAsToken(page, alice.token, `${endpoint}/${meeting.id}?scope=series`, { method: "DELETE" });
  }
});

test("calendar overlays reveal shared events, keep private events busy-only, and omit declined busy time", async ({ page }) => {
  const { alice, bob } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const created: string[] = [];
  const privateInput = meetingInput("Private roadmap title", "2030-01-09T10:00:00Z", "2030-01-09T11:00:00Z");
  try {
    const { meeting: privateEvent } = await requestAsToken(page, bob.token, endpoint, { method: "POST", body: privateInput });
    created.push(privateEvent.id);
    const { meeting: workspaceEvent } = await requestAsToken(page, bob.token, endpoint, {
      method: "POST", body: meetingInput("Shared planning", "2030-01-09T11:00:00Z", "2030-01-09T12:00:00Z", { visibility: "workspace" }),
    });
    created.push(workspaceEvent.id);
    const { meeting: declinedEvent } = await requestAsToken(page, bob.token, endpoint, {
      method: "POST", body: meetingInput("Declined one-to-one", "2030-01-09T12:00:00Z", "2030-01-09T13:00:00Z", { guestIds: [alice.id] }),
    });
    created.push(declinedEvent.id);
    await requestAsToken(page, alice.token, `${endpoint}/${declinedEvent.id}/rsvp`, { method: "PUT", body: { status: "declined" } });

    const overlay = await requestAsToken(page, alice.token, `${endpoint}?${period}&person=${bob.id}`);
    expect(overlay.meetings.map(item => item.id)).toContain(workspaceEvent.id);
    expect(overlay.meetings.find(item => item.id === workspaceEvent.id)).toMatchObject({ title: "Shared planning", guests: [] });
    expect(overlay.meetings.map(item => item.title)).not.toContain("Private roadmap title");
    expect(overlay.busy).toContainEqual({ start: new Date(privateInput.startsAt).toISOString(), end: new Date(privateInput.endsAt).toISOString() });
    expect(overlay.busy.some(block => block.start === declinedEvent.startsAt)).toBe(false);
  } finally {
    for (const id of created) await requestAsToken(page, bob.token, `${endpoint}/${id}`, { method: "DELETE" });
  }
});

test("calendar start alerts include pending, accepted, tentative and organizer events but exclude declined and later events", async ({ page }) => {
  const { alice, bob } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const startsAt = new Date(Date.now() + 7 * 60_000).toISOString();
  const endsAt = new Date(Date.parse(startsAt) + 30 * 60_000).toISOString();
  const laterStart = new Date(Date.now() + 12 * 60_000).toISOString();
  const laterEnd = new Date(Date.parse(laterStart) + 30 * 60_000).toISOString();
  const created: string[] = [];
  const responseEvents: Record<string, string> = {};
  try {
    for (const status of ["pending", "accepted", "tentative", "declined"]) {
      const { meeting } = await requestAsToken(page, alice.token, endpoint, {
        method: "POST", body: meetingInput(`Alert ${status}`, startsAt, endsAt, { guestIds: [bob.id] }),
      });
      created.push(meeting.id);
      responseEvents[status] = meeting.id;
      if (status !== "pending") await requestAsToken(page, bob.token, `${endpoint}/${meeting.id}/rsvp`, { method: "PUT", body: { status } });
    }
    const { meeting: later } = await requestAsToken(page, alice.token, endpoint, {
      method: "POST", body: meetingInput("Beyond reminder window", laterStart, laterEnd, { guestIds: [bob.id] }),
    });
    created.push(later.id);
    await requestAsToken(page, bob.token, "/users/notification-settings", { method: "PUT", body: { calendarReminders: true } });

    const bobReminders = await requestAsToken(page, bob.token, "/calendar/reminders");
    const ids = bobReminders.events.map(item => item.id);
    expect(ids).toContain(responseEvents.pending);
    expect(ids).toContain(responseEvents.accepted);
    expect(ids).toContain(responseEvents.tentative);
    expect(ids).not.toContain(responseEvents.declined);
    expect(ids).not.toContain(later.id);
  } finally {
    for (const id of created) await requestAsToken(page, alice.token, `${endpoint}/${id}`, { method: "DELETE" });
  }
});

test("invitees receive current update details, removal notices, and cancellation notices", async ({ page }) => {
  const { alice, bob } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const ids: string[] = [];
  try {
    const { meeting } = await requestAsToken(page, alice.token, endpoint, {
      method: "POST", body: meetingInput("Initial project sync", "2030-01-09T10:00:00Z", "2030-01-09T11:00:00Z", { guestIds: [bob.id] }),
    });
    ids.push(meeting.id);
    const updated = await requestAsToken(page, alice.token, `${endpoint}/${meeting.id}`, {
      method: "PATCH", body: { ...meetingInput("Moved project sync", "2030-01-09T12:00:00Z", "2030-01-09T13:00:00Z", { guestIds: [bob.id] }), revision: meeting.revision, scope: "occurrence" },
    });
    let inbox = await requestAsToken(page, bob.token, "/calendar/inbox");
    const update = inbox.updates.find(item => item.kind === "updated" && item.title === "Moved project sync");
    expect(update?.meeting).toMatchObject({ id: meeting.id, title: "Moved project sync", startsAt: updated.meeting.startsAt });

    await requestAsToken(page, alice.token, `${endpoint}/${meeting.id}`, {
      method: "PATCH", body: { ...meetingInput("Moved project sync", "2030-01-09T12:00:00Z", "2030-01-09T13:00:00Z"), revision: updated.meeting.revision, scope: "occurrence" },
    });
    inbox = await requestAsToken(page, bob.token, "/calendar/inbox");
    expect(inbox.updates.some(item => item.kind === "removed" && item.title === "Moved project sync" && item.meeting === null)).toBe(true);

    const { meeting: canceled } = await requestAsToken(page, alice.token, endpoint, {
      method: "POST", body: meetingInput("Canceled customer call", "2030-01-10T10:00:00Z", "2030-01-10T11:00:00Z", { guestIds: [bob.id] }),
    });
    ids.push(canceled.id);
    await requestAsToken(page, alice.token, `${endpoint}/${canceled.id}`, { method: "DELETE" });
    inbox = await requestAsToken(page, bob.token, "/calendar/inbox");
    expect(inbox.updates.some(item => item.kind === "canceled" && item.title === "Canceled customer call")).toBe(true);
  } finally {
    for (const id of ids) await requestAsToken(page, alice.token, `${endpoint}/${id}`, { method: "DELETE" }).catch(() => {});
  }
});

test("availability search finds a shared slot after overlapping busy events", async ({ page }) => {
  const { alice, bob } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const created: { id: string; owner: string }[] = [];
  const localInstant = (hour: number, minute: number) => new Date(2030, 0, 9, hour, minute).toISOString();
  const base = (title: string, start: number, end: number, guests: string[] = []) => meetingInput(title,
    localInstant(start, 0), localInstant(end, 0), { guestIds: guests });
  try {
    const { meeting: aliceBusy } = await requestAsToken(page, alice.token, endpoint, {
      method: "POST", body: base("Alice busy before overlap", 10, 11.5),
    });
    created.push({ id: aliceBusy.id, owner: alice.token });
    const { meeting: bobBusy } = await requestAsToken(page, bob.token, endpoint, {
      method: "POST", body: base("Bob busy after overlap", 11, 12),
    });
    created.push({ id: bobBusy.id, owner: bob.token });

    await page.clock.setFixedTime(new Date(2030, 0, 9, 8, 0));
    await page.addInitScript(token => localStorage.setItem("echo.token", token), alice.token);
    await page.goto("/calendar");
    await page.getByRole("button", { name: "Create event", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Title", exact: true }).fill(`Shared slot ${Date.now()}`);
    await dialog.locator('input[type="datetime-local"]').nth(0).fill("2030-01-09T10:30");
    await dialog.locator('input[type="datetime-local"]').nth(1).fill("2030-01-09T11:30");
    await dialog.getByRole("tab", { name: "Guests", exact: true }).click();
    await dialog.getByRole("searchbox").fill(bob.username);
    await dialog.locator(".echo-calendar-guest-list").getByRole("button", { name: `${bob.displayName} @${bob.username}`, exact: true }).click();
    await dialog.getByRole("button", { name: "Find a time", exact: true }).click();

    const availability = dialog.getByRole("region", { name: "Guest availability" });
    await expect(availability).toBeVisible();
    await expect(availability).toContainText("you");
    await expect(availability).toContainText(bob.displayName);
    const suggestions = availability.getByRole("button", { name: /^Use / });
    await expect(suggestions.first()).toContainText("12:00 – 1:00 PM");
    await suggestions.first().click();
    await expect(dialog.getByRole("textbox", { name: /Starts/ })).toHaveValue("2030-01-09T12:00");
    await expect(dialog.getByRole("textbox", { name: /Ends/ })).toHaveValue("2030-01-09T13:00");
  } finally {
    for (const item of created) await requestAsToken(page, item.owner, `${endpoint}/${item.id}`, { method: "DELETE" }).catch(() => {});
  }
});

test("two overlapping invitations can both be accepted and remain visible as a collision", async ({ page }) => {
  const { alice, bob, suffix } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const titles = [`Double booking A ${suffix}`, `Double booking B ${suffix}`];
  const ids: string[] = [];
  try {
    for (const title of titles) {
      const { meeting } = await requestAsToken(page, alice.token, endpoint, {
        method: "POST", body: meetingInput(title, "2030-01-09T10:00:00Z", "2030-01-09T11:00:00Z", { guestIds: [bob.id] }),
      });
      ids.push(meeting.id);
    }
    await page.clock.setFixedTime(new Date("2030-01-09T08:00:00Z"));
    await page.addInitScript(token => localStorage.setItem("echo.token", token), bob.token);
    await page.goto("/calendar");
    await page.getByRole("button", { name: "Invitations", exact: true }).click();
    const inbox = page.locator(".echo-calendar-invitation-item");
    for (const title of titles) {
      const row = inbox.filter({ hasText: title });
      await row.getByRole("button", { name: "Accept", exact: true }).click();
      await expect(row).toHaveCount(0);
    }
    const schedule = await requestAsToken(page, bob.token, `${endpoint}?${period}`);
    for (const id of ids) expect(schedule.meetings.find(item => item.id === id)?.guests).toContainEqual({ userId: bob.id, status: "accepted" });

    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Week", exact: true }).click();
    const cards = page.locator(".echo-full-week-event-copy").filter({ hasText: /Double booking [AB]/ });
    await expect(cards).toHaveCount(2);
    const boxes = await cards.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
    expect(boxes.every((box, index) => boxes.every((other, otherIndex) => index === otherIndex ||
      box.right <= other.left + 1 || other.right <= box.left + 1))).toBe(true);
  } finally {
    for (const id of ids) await requestAsToken(page, alice.token, `${endpoint}/${id}`, { method: "DELETE" }).catch(() => {});
  }
});

test("maximum-size and multi-day events remain readable; values beyond limits are rejected", async ({ page }) => {
  const { alice, suffix } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const longTitle = (`Customer workshop ${suffix} ` + "界 ".repeat(100)).slice(0, 160);
  const description = "D".repeat(4000);
  const room = "R".repeat(120);
  let createdId: string | undefined;
  let seriesId: string | undefined;
  const localInstant = (day: number, hour: number, minute: number) => new Date(2030, 0, day, hour, minute).toISOString();
  try {
    const { meeting } = await requestAsToken(page, alice.token, endpoint, {
      method: "POST", body: meetingInput(longTitle, localInstant(9, 23, 30), localInstant(11, 0, 30), { description, room }),
    });
    createdId = meeting.id;
    expect(meeting.title).toHaveLength(160);
    expect(meeting.description).toHaveLength(4000);
    expect(meeting.room).toHaveLength(120);

    const { meeting: series } = await requestAsToken(page, alice.token, endpoint, {
      method: "POST", body: { ...meetingInput(`Maximum recurrence ${suffix}`, localInstant(9, 9, 0), localInstant(9, 10, 0)), repeat: { frequency: "daily", count: 52 } },
    });
    seriesId = series.seriesId;
    const tooMany = await page.request.post(`/api${endpoint}`, { headers: { Authorization: `Bearer ${alice.token}` }, data: {
      ...meetingInput(`Invalid recurrence ${suffix}`, localInstant(9, 9, 0), localInstant(9, 10, 0)), repeat: { frequency: "daily", count: 53 },
    } });
    expect(tooMany.status()).toBe(400);
    for (const invalid of [
      meetingInput("T".repeat(161), localInstant(9, 9, 0), localInstant(9, 10, 0)),
      { ...meetingInput("Long notes", localInstant(9, 9, 0), localInstant(9, 10, 0)), description: "D".repeat(4001) },
      { ...meetingInput("Long room", localInstant(9, 9, 0), localInstant(9, 10, 0)), room: "R".repeat(121) },
    ]) {
      const response = await page.request.post(`/api${endpoint}`, { headers: { Authorization: `Bearer ${alice.token}` }, data: invalid });
      expect(response.status()).toBe(400);
    }

    await page.clock.setFixedTime(new Date("2030-01-09T08:00:00Z"));
    await page.setViewportSize({ width: 375, height: 812 });
    await page.addInitScript(token => localStorage.setItem("echo.token", token), alice.token);
    await page.goto("/calendar");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    const card = page.locator(".echo-calendar-event-meeting").filter({ hasText: longTitle });
    await expect(card.first()).toBeVisible();
    await card.first().click();
    const details = page.getByRole("dialog");
    await expect(details).toContainText("09/01/2030");
    await expect(details).toContainText("11/01/2030");
    await expect(details).toContainText(room);
    await details.getByRole("tab", { name: "Description", exact: true }).click();
    await expect(details.locator(".echo-calendar-description")).toHaveText(description);
  } finally {
    if (createdId) await requestAsToken(page, alice.token, `${endpoint}/${createdId}`, { method: "DELETE" }).catch(() => {});
    if (seriesId) await requestAsToken(page, alice.token, `${endpoint}/${seriesId}?scope=series`, { method: "DELETE" }).catch(() => {});
  }
});

test("mobile reminder queue promotes after dismissal and handles maximum-length event titles", async ({ page }) => {
  const { alice, suffix } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const titles = [
    (`Release readiness ${suffix} ` + "W".repeat(160)).slice(0, 160),
    `Second reminder ${suffix}`,
    `Third reminder ${suffix}`,
  ];
  const startsAt = new Date(Date.now() + 6 * 60_000).toISOString();
  const endsAt = new Date(Date.parse(startsAt) + 45 * 60_000).toISOString();
  const ids: string[] = [];
  try {
    for (const title of titles) {
      const { meeting } = await requestAsToken(page, alice.token, endpoint, {
        method: "POST", body: meetingInput(title, startsAt, endsAt, { room: "Project room" }),
      });
      ids.push(meeting.id);
    }
    await requestAsToken(page, alice.token, "/users/notification-settings", { method: "PUT", body: { calendarReminders: true } });
    await page.setViewportSize({ width: 375, height: 667 });
    await page.addInitScript(() => {
      const target = window as any;
      target.nativeNotifications = [];
      target.echoDesktopNotifications = { onNotificationClick() {}, showNotification: notification => { target.nativeNotifications.push(notification); return "native-test"; } };
      document.hasFocus = () => true;
      localStorage.setItem("echo.notify", "on");
    });
    await page.addInitScript(token => localStorage.setItem("echo.token", token), alice.token);
    await page.goto("/calendar");

    const alerts = page.locator(".calendar-reminder-alerts");
    await expect(alerts).toContainText(titles[0]);
    await expect(alerts).toContainText("2 more reminders");
    const activeTitle = alerts.locator(".calendar-reminder-alert-content strong");
    await expect(activeTitle).toHaveAttribute("aria-label", titles[0]);
    await expect(activeTitle).toHaveCSS("-webkit-line-clamp", "2");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await expect(alerts).toBeInViewport({ ratio: 1 });
    const alertBounds = await alerts.boundingBox();
    expect(alertBounds).not.toBeNull();
    expect(alertBounds!.x).toBeGreaterThanOrEqual(0);
    expect(alertBounds!.x + alertBounds!.width).toBeLessThanOrEqual(375);
    await expect.poll(() => page.evaluate(() => (window as any).nativeNotifications.length)).toBe(0);

    await alerts.getByRole("button", { name: "Close", exact: true }).click();
    await expect(alerts).toContainText(titles[1]);
    await alerts.getByRole("button", { name: "1 more reminder due", exact: true }).click();
    await page.locator("#calendar-reminder-queue").getByRole("button", { name: `Close · ${titles[2]}`, exact: true }).click();
    await expect(alerts.getByRole("button", { name: /more reminders/ })).toHaveCount(0);
    await alerts.getByRole("button", { name: "View calendar", exact: true }).click();
    await expect(page.getByRole("dialog", { name: titles[1] })).toBeVisible();
    await expect(alerts).toHaveCount(0);
  } finally {
    for (const id of ids) await requestAsToken(page, alice.token, `${endpoint}/${id}`, { method: "DELETE" }).catch(() => {});
  }
});

test("calendar reminders stop after an event starts and clear the visible alert", async ({ page }) => {
  const { alice } = await seedWorkspaceFixture(page);
  const now = Date.parse("2030-01-09T08:00:00Z");
  let events = [{ id: "calendar-started-qa", title: "Standup is starting", room: "Atlas", startsAt: new Date(now + 2 * 60_000).toISOString() }];
  await requestAsToken(page, alice.token, "/users/notification-settings", { method: "PUT", body: { calendarReminders: true } });
  await page.clock.install({ time: new Date(now) });
  await page.route("**/api/calendar/reminders", async route => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ events }) });
  });
  await page.addInitScript(token => localStorage.setItem("echo.token", token), alice.token);
  await page.goto("/calendar");

  const alerts = page.locator(".calendar-reminder-alerts");
  await expect(alerts).toContainText("Standup is starting");
  await expect(alerts).toContainText("is starting in 2 minutes");
  await page.clock.fastForward(60_000);
  await expect(alerts).toContainText("is starting in 1 minute");

  events = [];
  await page.clock.fastForward(15_000);
  await expect(alerts).toHaveCount(0);
});

test("moving an event clears its old alert and reminds again when the new time is within ten minutes", async ({ page }) => {
  const { alice } = await seedWorkspaceFixture(page);
  const now = Date.parse("2030-01-09T08:00:00Z");
  let events = [{ id: "calendar-moved-qa", title: "Planning moved", room: "Atlas", startsAt: new Date(now + 5 * 60_000).toISOString() }];
  await requestAsToken(page, alice.token, "/users/notification-settings", { method: "PUT", body: { calendarReminders: true } });
  await page.clock.install({ time: new Date(now) });
  await page.route("**/api/calendar/reminders", async route => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ events }) });
  });
  await page.addInitScript(token => localStorage.setItem("echo.token", token), alice.token);
  await page.goto("/calendar");

  const alerts = page.locator(".calendar-reminder-alerts");
  await expect(alerts).toContainText("Planning moved");
  await expect(alerts).toContainText("is starting in 5 minutes");

  // Moving it beyond the reminder window removes the stale alert on refresh.
  events = [];
  await page.clock.fastForward(15_000);
  await expect(alerts).toHaveCount(0);

  // When the new start is back inside the window, the same event gets a fresh alert.
  events = [{ id: "calendar-moved-qa", title: "Planning moved", room: "Orion", startsAt: new Date(now + 8 * 60_000).toISOString() }];
  await page.clock.fastForward(15_000);
  await expect(alerts).toContainText("Planning moved");
  await expect(alerts).toContainText("is starting in 8 minutes");
  await expect(alerts).toContainText("Orion");
});

test("the calendar reminder API tracks moved starts and excludes events once they have started", async ({ page }) => {
  const { alice } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const initialStart = new Date(Date.now() + 5 * 60_000);
  const duration = 30 * 60_000;
  let createdId: string | undefined;
  try {
    const { meeting } = await requestAsToken(page, alice.token, endpoint, {
      method: "POST", body: meetingInput("Reminder API move lifecycle", initialStart.toISOString(), new Date(initialStart.getTime() + duration).toISOString()),
    });
    createdId = meeting.id;
    await requestAsToken(page, alice.token, "/users/notification-settings", { method: "PUT", body: { calendarReminders: true } });
    let reminders = await requestAsToken(page, alice.token, "/calendar/reminders");
    expect(reminders.events.find(item => item.id === meeting.id)?.startsAt).toBe(meeting.startsAt);

    const outsideStart = new Date(Date.now() + 20 * 60_000);
    const movedLater = await requestAsToken(page, alice.token, `${endpoint}/${meeting.id}/time`, {
      method: "PATCH", body: { revision: meeting.revision, startsAt: outsideStart.toISOString(), endsAt: new Date(outsideStart.getTime() + duration).toISOString() },
    });
    reminders = await requestAsToken(page, alice.token, "/calendar/reminders");
    expect(reminders.events.some(item => item.id === meeting.id)).toBe(false);

    const backInWindowStart = new Date(Date.now() + 8 * 60_000);
    const movedEarlier = await requestAsToken(page, alice.token, `${endpoint}/${meeting.id}/time`, {
      method: "PATCH", body: { revision: movedLater.meeting.revision, startsAt: backInWindowStart.toISOString(), endsAt: new Date(backInWindowStart.getTime() + duration).toISOString() },
    });
    reminders = await requestAsToken(page, alice.token, "/calendar/reminders");
    expect(reminders.events.find(item => item.id === meeting.id)?.startsAt).toBe(movedEarlier.meeting.startsAt);

    const pastStart = new Date(Date.now() - 2 * 60_000);
    await requestAsToken(page, alice.token, `${endpoint}/${meeting.id}/time`, {
      method: "PATCH", body: { revision: movedEarlier.meeting.revision, startsAt: pastStart.toISOString(), endsAt: new Date(pastStart.getTime() + duration).toISOString() },
    });
    reminders = await requestAsToken(page, alice.token, "/calendar/reminders");
    expect(reminders.events.some(item => item.id === meeting.id)).toBe(false);
  } finally {
    if (createdId) await requestAsToken(page, alice.token, `${endpoint}/${createdId}`, { method: "DELETE" }).catch(() => {});
  }
});

for (const viewport of [{ width: 1280, height: 850 }, { width: 375, height: 812 }]) {
  test(`calendar and Echo message reminder queues coexist at ${viewport.width}px`, async ({ page }) => {
    const { alice, suffix, messages } = await seedWorkspaceFixture(page);
    const calendarEndpoint = "/calendar/meetings";
    const oldReminders = await requestAsToken(page, alice.token, "/reminders");
    for (const item of oldReminders.items) await requestAsToken(page, alice.token, `/reminders/${item.id}`, { method: "DELETE" });

    const eventTitles = [`Calendar collision A ${suffix}`, `Calendar collision B ${suffix}`, `Calendar collision C ${suffix}`];
    const eventStart = new Date(Date.now() + 5 * 60_000).toISOString();
    const eventEnd = new Date(Date.parse(eventStart) + 45 * 60_000).toISOString();
    const eventIds: string[] = [];
    const messageReminderIds: string[] = [];
    try {
      for (const title of eventTitles) {
        const { meeting } = await requestAsToken(page, alice.token, calendarEndpoint, {
          method: "POST", body: meetingInput(title, eventStart, eventEnd),
        });
        eventIds.push(meeting.id);
      }
      const dueAt = new Date(Date.now() + 1_500).toISOString();
      for (const message of [messages.searchHit, messages.formatted, messages.threadReply]) {
        const { reminder } = await requestAsToken(page, alice.token, "/reminders", {
          method: "POST", body: { messageId: message.id, dueAt },
        });
        messageReminderIds.push(reminder.id);
      }
      await requestAsToken(page, alice.token, "/users/notification-settings", { method: "PUT", body: { calendarReminders: true } });
      await expect.poll(() => Date.now() >= Date.parse(dueAt)).toBe(true);

      await page.setViewportSize(viewport);
      await page.addInitScript(() => {
        const target = window as any;
        target.nativeNotifications = [];
        target.echoDesktopNotifications = { onNotificationClick() {}, showNotification: notification => { target.nativeNotifications.push(notification); return "native-test"; } };
        document.hasFocus = () => true;
        localStorage.setItem("echo.notify", "on");
      });
      await page.addInitScript(token => localStorage.setItem("echo.token", token), alice.token);
      await page.goto("/calendar");

      const eventAlert = page.locator(".calendar-reminder-alerts");
      const messageAlert = page.getByTestId("reminder-alert");
      await expect(eventAlert).toContainText(eventTitles[0]);
      await expect(eventAlert).toContainText("2 more reminders due");
      await expect(messageAlert).toBeVisible();
      await expect(messageAlert).toContainText("2 more reminders due");
      await expect.poll(() => page.evaluate(() => (window as any).nativeNotifications.length)).toBe(0);

      const eventBounds = await eventAlert.boundingBox();
      const messageBounds = await messageAlert.boundingBox();
      expect(eventBounds).not.toBeNull();
      expect(messageBounds).not.toBeNull();
      expect(Math.abs(eventBounds!.width - messageBounds!.width)).toBeLessThan(1);
      expect(eventBounds!.y).toBeGreaterThanOrEqual(messageBounds!.y + messageBounds!.height + 8);
      expect(eventBounds!.x).toBeGreaterThanOrEqual(0);
      expect(eventBounds!.x + eventBounds!.width).toBeLessThanOrEqual(viewport.width);
      expect(messageBounds!.x).toBeGreaterThanOrEqual(0);
      expect(messageBounds!.x + messageBounds!.width).toBeLessThanOrEqual(viewport.width);
      await page.waitForTimeout(250);

      await messageAlert.getByRole("button", { name: "2 more reminders due", exact: true }).click();
      await expect(page.locator("#message-reminder-queue")).toBeVisible();
      await expect(page.locator("#message-reminder-queue .calendar-reminder-queue-row")).toHaveCount(2);
      await eventAlert.getByRole("button", { name: "2 more reminders due", exact: true }).click();
      await expect(page.locator("#calendar-reminder-queue")).toBeVisible();
      await expect(page.locator("#calendar-reminder-queue .calendar-reminder-queue-row")).toHaveCount(2);
      await messageAlert.getByRole("button", { name: "Hide other reminders", exact: true }).click();
      await eventAlert.getByRole("button", { name: "Hide other reminders", exact: true }).click();

      const firstMessage = await messageAlert.locator('p[role="status"]').innerText();
      await messageAlert.getByRole("button", { name: "Dismiss notification", exact: true }).click();
      await expect(messageAlert).toContainText("1 more reminder due");
      await expect(messageAlert.locator('p[role="status"]')).not.toHaveText(firstMessage);
      await expect(eventAlert).toContainText("2 more reminders due");

      await eventAlert.getByRole("button", { name: "2 more reminders due", exact: true }).click();
      await page.locator("#calendar-reminder-queue").getByRole("button").filter({ hasText: eventTitles[1] }).click();
      await expect(page.getByRole("dialog", { name: eventTitles[1] })).toBeVisible();
      await expect(eventAlert).toContainText(eventTitles[0]);
      await expect(eventAlert).not.toContainText(eventTitles[1]);
      await expect(messageAlert).toBeVisible();
      await expect(messageAlert).toContainText("1 more reminder due");
    } finally {
      for (const id of messageReminderIds) await requestAsToken(page, alice.token, `/reminders/${id}`, { method: "DELETE" }).catch(() => {});
      for (const id of eventIds) await requestAsToken(page, alice.token, `${calendarEndpoint}/${id}`, { method: "DELETE" }).catch(() => {});
    }
  });
}

test("same-time title and room edits refresh an active reminder", async ({ page }) => {
  const { alice } = await seedWorkspaceFixture(page);
  const now = Date.parse("2030-01-09T08:00:00Z");
  let events = [{ id: "same-time-edit", title: "Old title", room: "Old room", startsAt: new Date(now + 5 * 60_000).toISOString() }];
  await page.clock.install({ time: new Date(now) });
  await page.route("**/api/calendar/reminders", route => route.fulfill({ json: { events } }));
  await page.addInitScript(token => localStorage.setItem("echo.token", token), alice.token);
  await page.goto("/calendar");
  const alert = page.locator(".calendar-reminder-alerts");
  await expect(alert).toContainText("Old title");
  events = [{ ...events[0], title: "Updated title", room: "New room" }];
  await page.clock.fastForward(15_000);
  await expect(alert).toContainText("Updated title");
  await expect(alert).toContainText("New room");
  await expect(alert).not.toContainText("Old room");
});

test("disabling calendar reminders clears visible alerts and reenabling restores eligible events", async ({ page }) => {
  const { alice } = await seedWorkspaceFixture(page);
  const now = Date.parse("2030-01-09T08:00:00Z");
  const events = [{ id: "toggle-reminders", title: "Settings reminder", startsAt: new Date(now + 5 * 60_000).toISOString() }];
  await requestAsToken(page, alice.token, "/users/notification-settings", { method: "PUT", body: { calendarReminders: true } });
  await page.route("**/api/calendar/reminders", route => route.fulfill({ json: { events } }));
  await page.clock.install({ time: new Date(now) });
  await page.addInitScript(token => localStorage.setItem("echo.token", token), alice.token);
  await page.goto("/calendar");
  const alert = page.locator(".calendar-reminder-alerts");
  await expect(alert).toContainText("Settings reminder");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Preferences", exact: true }).click();
  const preference = page.getByRole("checkbox", { name: /Notify me 10 minutes before/ });
  await expect(preference).toBeChecked();
  await preference.uncheck();
  await expect(alert).toHaveCount(0);
  await expect.poll(async () => (await requestAsToken(page, alice.token, "/users/notification-settings")).calendarReminders).toBe(false);
  await preference.check();
  await expect(alert).toContainText("Settings reminder");
  await expect.poll(async () => (await requestAsToken(page, alice.token, "/users/notification-settings")).calendarReminders).toBe(true);
});

test("calendar reminders recover after sleep and skip events already started", async ({ page }) => {
  const { alice } = await seedWorkspaceFixture(page);
  const now = Date.parse("2030-01-09T08:00:00Z");
  let events = [{ id: "sleep-reminder", title: "After sleep", startsAt: new Date(now + 5 * 60_000).toISOString() }];
  await page.route("**/api/calendar/reminders", route => route.fulfill({ json: { events } }));
  await requestAsToken(page, alice.token, "/users/notification-settings", { method: "PUT", body: { calendarReminders: true } });
  await page.clock.install({ time: new Date(now) });
  await page.addInitScript(token => localStorage.setItem("echo.token", token), alice.token);
  await page.goto("/calendar");
  const alert = page.locator(".calendar-reminder-alerts");
  await expect(alert).toContainText("After sleep");
  await page.clock.fastForward(4 * 60_000);
  await expect(alert).toContainText("is starting in 1 minute");
  events = [];
  await page.clock.fastForward(2 * 60_000);
  await expect(alert).toHaveCount(0);
});

test("workspace viewers and all-day events do not receive timed event reminders", async ({ page }) => {
  const { alice, bob } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const startsAt = new Date(Date.now() + 5 * 60_000).toISOString();
  const endsAt = new Date(Date.parse(startsAt) + 30 * 60_000).toISOString();
  const created: string[] = [];
  try {
    const { meeting: workspaceEvent } = await requestAsToken(page, alice.token, endpoint, { method: "POST", body: meetingInput("Workspace open event", startsAt, endsAt, { visibility: "workspace" }) });
    created.push(workspaceEvent.id);
    const allDay = meetingInput("All-day planning", startsAt, endsAt, { allDayStart: new Date().toISOString().slice(0, 10), allDayEnd: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) });
    const { meeting: allDayEvent } = await requestAsToken(page, alice.token, endpoint, { method: "POST", body: allDay });
    created.push(allDayEvent.id);
    await requestAsToken(page, bob.token, "/users/notification-settings", { method: "PUT", body: { calendarReminders: true } });
    const reminders = await requestAsToken(page, bob.token, "/calendar/reminders");
    expect(reminders.events.some(item => item.id === workspaceEvent.id)).toBe(false);
    expect(reminders.events.some(item => item.id === allDayEvent.id)).toBe(false);
  } finally {
    for (const id of created) await requestAsToken(page, alice.token, `${endpoint}/${id}`, { method: "DELETE" }).catch(() => {});
  }
});

test("removing or declining an invite removes its event from reminder eligibility", async ({ page }) => {
  const { alice, bob } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const start = new Date(Date.now() + 5 * 60_000);
  const ids: string[] = [];
  try {
    const { meeting: removed } = await requestAsToken(page, alice.token, endpoint, { method: "POST", body: meetingInput("Removed invite", start.toISOString(), new Date(start.getTime() + 30 * 60_000).toISOString(), { guestIds: [bob.id] }) });
    ids.push(removed.id);
    await requestAsToken(page, alice.token, `${endpoint}/${removed.id}`, { method: "PATCH", body: { ...meetingInput("Removed invite", start.toISOString(), new Date(start.getTime() + 30 * 60_000).toISOString()), revision: removed.revision, scope: "occurrence" } });
    const { meeting: declined } = await requestAsToken(page, alice.token, endpoint, { method: "POST", body: meetingInput("Declined invite", start.toISOString(), new Date(start.getTime() + 30 * 60_000).toISOString(), { guestIds: [bob.id] }) });
    ids.push(declined.id);
    await requestAsToken(page, bob.token, `${endpoint}/${declined.id}/rsvp`, { method: "PUT", body: { status: "declined" } });
    const reminders = await requestAsToken(page, bob.token, "/calendar/reminders");
    expect(reminders.events.some(item => ids.includes(item.id))).toBe(false);
    const inbox = await requestAsToken(page, bob.token, "/calendar/inbox");
    expect(inbox.updates.some(item => item.kind === "removed" && item.title === "Removed invite")).toBe(true);
  } finally {
    for (const id of ids) await requestAsToken(page, alice.token, `${endpoint}/${id}`, { method: "DELETE" }).catch(() => {});
  }
});

test("recurring occurrences keep local wall time across daylight saving and one cancellation preserves later reminders", async ({ page }) => {
  const { alice } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const created: string[] = [];
  try {
    const { meeting } = await requestAsToken(page, alice.token, endpoint, { method: "POST", body: {
      ...meetingInput("DST weekly QA", "2030-03-03T14:00:00Z", "2030-03-03T15:00:00Z"),
      timeZone: "America/New_York", repeat: { frequency: "weekly", count: 3 },
    } });
    created.push(meeting.id);
    let series = (await requestAsToken(page, alice.token, `${endpoint}?start=2030-03-01T00:00:00Z&end=2030-03-25T00:00:00Z&firstDay=2030-03-01&endDay=2030-03-25`)).meetings.filter(item => item.seriesId === meeting.seriesId).sort((a,b) => a.startsAt.localeCompare(b.startsAt));
    expect(series).toHaveLength(3);
    expect(series.map(item => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false }).format(new Date(item.startsAt)))).toEqual(["09", "09", "09"]);
    await requestAsToken(page, alice.token, `${endpoint}/${series[0].id}?scope=occurrence`, { method: "DELETE" });
    series = (await requestAsToken(page, alice.token, `${endpoint}?start=2030-03-01T00:00:00Z&end=2030-03-25T00:00:00Z&firstDay=2030-03-01&endDay=2030-03-25`)).meetings.filter(item => item.seriesId === meeting.seriesId);
    expect(series).toHaveLength(2);
    expect(series.map(item => item.id)).not.toContain(meeting.id);
  } finally {
    await requestAsToken(page, alice.token, `${endpoint}/${created[0]}?scope=series`, { method: "DELETE" }).catch(() => {});
  }
});

test("availability has no free slot across conflicts and excludes the event being edited", async ({ page }) => {
  const { alice, bob } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  const start = new Date(2040, 0, 9, 9).toISOString();
  const ownEnd = new Date(2040, 0, 9, 13).toISOString();
  const guestStart = ownEnd;
  const end = new Date(2040, 0, 9, 17).toISOString();
  const created: { id: string; token: string }[] = [];
  try {
    const { meeting: own } = await requestAsToken(page, alice.token, endpoint, { method: "POST", body: meetingInput("Own availability hold", start, ownEnd) });
    created.push({ id: own.id, token: alice.token });
    const { meeting: guest } = await requestAsToken(page, bob.token, endpoint, { method: "POST", body: meetingInput("Guest availability hold", guestStart, end, { guestIds: [alice.id] }) });
    created.push({ id: guest.id, token: bob.token });
    await requestAsToken(page, alice.token, `${endpoint}/${guest.id}/rsvp`, { method: "PUT", body: { status: "accepted" } });
    const availability = await requestAsToken(page, alice.token, "/calendar/availability", { method: "POST", body: { start, end, userIds: [alice.id, bob.id] } });
    expect(availability.busy[alice.id]).toHaveLength(1);
    expect(availability.busy[alice.id][0]).toEqual({ start, end });
    expect(availability.busy[bob.id]).toHaveLength(1);
    const withoutOwn = await requestAsToken(page, alice.token, "/calendar/availability", { method: "POST", body: { start, end, userIds: [alice.id, bob.id], excludeMeetingId: own.id } });
    expect(withoutOwn.busy[alice.id]).toHaveLength(1);
    expect(withoutOwn.busy[alice.id][0]).toEqual({ start: guestStart, end });
  } finally {
    for (const entry of created) await requestAsToken(page, entry.token, `${endpoint}/${entry.id}`, { method: "DELETE" }).catch(() => {});
  }
});

test("failed reminder feed retries and recovers without losing an eligible alert", async ({ page }) => {
  const { alice } = await seedWorkspaceFixture(page);
  const now = Date.parse("2030-01-09T08:00:00Z");
  let attempts = 0;
  await requestAsToken(page, alice.token, "/users/notification-settings", { method: "PUT", body: { calendarReminders: true } });
  await page.clock.install({ time: new Date(now) });
  await page.route("**/api/calendar/reminders", route => {
    attempts++;
    if (attempts === 1) return route.fulfill({ status: 503, json: { error: "temporary failure" } });
    return route.fulfill({ json: { events: [{ id: "retry-reminder", title: "Recovered reminder", startsAt: new Date(now + 5 * 60_000).toISOString() }] } });
  });
  await page.addInitScript(token => localStorage.setItem("echo.token", token), alice.token);
  await page.goto("/calendar");
  const alert = page.locator(".calendar-reminder-alerts");
  await expect.poll(() => attempts).toBeGreaterThanOrEqual(1);
  await page.clock.fastForward(2_000);
  await expect(alert).toContainText("Recovered reminder");
  expect(attempts).toBeGreaterThanOrEqual(2);
});

test("two open tabs share the reminder claim and do not duplicate a native alert", async ({ browser }) => {
  const context = await browser.newContext();
  const seed = await context.newPage();
  const { alice } = await seedWorkspaceFixture(seed);
  const now = Date.parse("2030-01-09T08:00:00Z");
  await requestAsToken(seed, alice.token, "/users/notification-settings", { method: "PUT", body: { calendarReminders: true } });
  await seed.close();
  await context.addInitScript(token => {
    localStorage.setItem("echo.token", token);
    const target = window as any;
    target.nativeNotifications = [];
    target.echoDesktopNotifications = { onNotificationClick() {}, showNotification: notification => { target.nativeNotifications.push(notification); return "native-test"; } };
    document.hasFocus = () => false;
  }, alice.token);
  const pages = [await context.newPage(), await context.newPage()];
  for (const page of pages) {
    await page.clock.install({ time: new Date(now) });
    await page.route("**/api/users/notification-settings", route => route.fulfill({ json: { calendarReminders: true } }));
    await page.route("**/api/calendar/reminders", route => route.fulfill({ json: { events: [{ id: "cross-tab-reminder", title: "One shared alert", startsAt: new Date(now + 5 * 60_000).toISOString() }] } }));
  }
  await pages[0].goto("/calendar");
  await expect(pages[0].locator(".calendar-reminder-alerts")).toContainText("One shared alert");
  const claimKey = `echo.calendar.reminders.${alice.id}`;
  const firstClaim = await pages[0].evaluate(key => localStorage.getItem(key), claimKey);
  expect(firstClaim).toContain("cross-tab-reminder");
  await pages[1].goto("/calendar");
  const secondClaim = await pages[1].evaluate(key => localStorage.getItem(key), claimKey);
  expect(secondClaim).toBe(firstClaim);
  await expect(pages[1].locator(".calendar-reminder-alerts")).toContainText("One shared alert");
  await expect.poll(async () => {
    const counts = await Promise.all(pages.map(page => page.evaluate(() => (window as any).nativeNotifications.length)));
    return counts.reduce((total, count) => total + count, 0);
  }).toBe(1);
  await context.close();
});

test("RSVP changes scoped to one recurring occurrence preserve other replies", async ({ page }) => {
  const { alice, bob } = await seedWorkspaceFixture(page);
  const endpoint = "/calendar/meetings";
  let seriesRoot: string | undefined;
  try {
    const { meeting } = await requestAsToken(page, alice.token, endpoint, { method: "POST", body: {
      ...meetingInput("Occurrence RSVP scope", "2030-01-09T10:00:00Z", "2030-01-09T11:00:00Z", { guestIds: [bob.id] }),
      repeat: { frequency: "daily", count: 3 },
    } });
    seriesRoot = meeting.id;
    let series = (await requestAsToken(page, alice.token, `${endpoint}?${period}`)).meetings.filter(item => item.seriesId === meeting.seriesId).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    expect(series).toHaveLength(3);
    await requestAsToken(page, bob.token, `${endpoint}/${series[1].id}/rsvp`, { method: "PUT", body: { status: "declined", scope: "occurrence" } });
    series = (await requestAsToken(page, alice.token, `${endpoint}?${period}`)).meetings.filter(item => item.seriesId === meeting.seriesId).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    expect(series.map(item => item.guests.find(guest => guest.userId === bob.id)?.status)).toEqual(["pending", "declined", "pending"]);
  } finally {
    if (seriesRoot) await requestAsToken(page, alice.token, `${endpoint}/${seriesRoot}?scope=series`, { method: "DELETE" }).catch(() => {});
  }
});

test("removing one eligible event clears only its alert and keeps the next reminder", async ({ page }) => {
  const { alice } = await seedWorkspaceFixture(page);
  const now = Date.parse("2030-01-09T08:00:00Z");
  let events = [
    { id: "remove-one", title: "Removed from calendar", startsAt: new Date(now + 5 * 60_000).toISOString() },
    { id: "keep-one", title: "Still scheduled", startsAt: new Date(now + 6 * 60_000).toISOString() },
  ];
  await requestAsToken(page, alice.token, "/users/notification-settings", { method: "PUT", body: { calendarReminders: true } });
  await page.clock.install({ time: new Date(now) });
  await page.route("**/api/calendar/reminders", route => route.fulfill({ json: { events } }));
  await page.addInitScript(token => localStorage.setItem("echo.token", token), alice.token);
  await page.goto("/calendar");
  const alert = page.locator(".calendar-reminder-alerts");
  await expect(alert).toContainText("Removed from calendar");
      await expect(alert).toContainText("1 more reminder due");
  events = events.slice(1);
  await page.clock.fastForward(15_000);
  await expect(alert).toContainText("Still scheduled");
  await expect(alert).not.toContainText("Removed from calendar");
});
