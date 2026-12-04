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
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await expect(alerts).toBeInViewport({ ratio: 1 });
    const alertBounds = await alerts.boundingBox();
    expect(alertBounds).not.toBeNull();
    expect(alertBounds!.x).toBeGreaterThanOrEqual(0);
    expect(alertBounds!.x + alertBounds!.width).toBeLessThanOrEqual(375);
    await expect.poll(() => page.evaluate(() => (window as any).nativeNotifications.length)).toBe(0);

    await alerts.getByRole("button", { name: "Close", exact: true }).click();
    await expect(alerts).toContainText(titles[1]);
    await alerts.getByRole("button", { name: "1 more reminders", exact: true }).click();
    await page.locator("#calendar-reminder-queue").getByRole("button", { name: `Close · ${titles[2]}`, exact: true }).click();
    await expect(alerts.getByRole("button", { name: /more reminders/ })).toHaveCount(0);
    await alerts.getByRole("button", { name: "View calendar", exact: true }).click();
    await expect(page.getByRole("dialog", { name: titles[1] })).toBeVisible();
    await expect(alerts).toHaveCount(0);
  } finally {
    for (const id of ids) await requestAsToken(page, alice.token, `${endpoint}/${id}`, { method: "DELETE" }).catch(() => {});
  }
});
