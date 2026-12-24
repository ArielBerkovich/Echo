import { expect, test } from "@playwright/test";
import { channelRow, deferred, requestAsToken, seedWorkspaceFixture } from "./helpers.js";

test("a remote schedule change refreshes the banner but ordinary messages do not", async ({ page }) => {
  const { alice, bob, projectChannel } = await seedWorkspaceFixture(page);
  const channelId = projectChannel.id;
  let reads = 0;
  page.on("request", request => {
    if (request.url().endsWith("/scheduled?channelId=" + channelId)) reads++;
  });
  await page.goto("/channels/" + projectChannel.name);
  await expect(page.getByTestId("channel-view")).toHaveAttribute("data-channel-joined", "true");
  await expect.poll(() => reads).toBeGreaterThan(0);
  const initial = reads;
  const text = "Live traffic " + Date.now();
  await requestAsToken(page, bob.token, "/channels/" + channelId + "/messages", {
    method: "POST", body: { body: text },
  });
  await expect(page.locator(".message").filter({ hasText: text })).toBeVisible();
  const banner = page.locator(".scheduled-banner");
  const created = await requestAsToken(page, alice.token, "/scheduled", {
    method: "POST", body: { channelId, body: text, scheduledFor: new Date(Date.now() + 3600000).toISOString() },
  });
  try {
    await expect(banner).toBeVisible();
    expect(reads).toBe(initial + 1);
  } finally {
    await requestAsToken(page, alice.token, "/scheduled/" + created.scheduled.id, { method: "DELETE" });
  }
  await expect(banner).toBeHidden();
});

test("mention suggestions load on demand and update after group changes", async ({ page }) => {
  const { alice, projectChannel, suffix } = await seedWorkspaceFixture(page);
  const name = "Picker " + suffix;
  const { group } = await requestAsToken(page, alice.token, "/groups", { method: "POST", body: { name } });
  try {
    let reads = 0;
    page.on("request", request => {
      if (request.url().includes("/api/groups?")) reads++;
    });
    await page.goto("/channels/" + projectChannel.name);
    const editor = page.getByTestId("composer-editor");
    await editor.click();
    expect(reads).toBe(0);
    await editor.pressSequentially("@picker");
    await expect(page.locator(".mention-item").getByText(name)).toBeVisible();
    expect(reads).toBe(1);
    const updated = name + " Team";
    await requestAsToken(page, alice.token, "/groups/" + group.id, { method: "PATCH", body: { name: updated } });
    await expect(page.locator(".mention-item").getByText(updated)).toBeVisible();
  } finally {
    await requestAsToken(page, alice.token, "/groups/" + group.id, { method: "DELETE" });
  }
});

test("brief hover skips channel history while sustained hover prefetches", async ({ page }) => {
  const { projectChannel } = await seedWorkspaceFixture(page);
  const history = "/channels/" + projectChannel.id + "/messages";
  let requests = 0;
  page.on("request", request => {
    if (request.url().endsWith(history)) requests++;
  });
  await page.goto("/channels/general");
  const row = channelRow(page, projectChannel.name);
  await row.evaluate(element => {
    element.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    element.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
  });
  await page.waitForTimeout(180);
  expect(requests).toBe(0);
  await row.hover();
  await expect.poll(() => requests).toBe(1);
  await row.click();
  await expect(page.getByTestId("channel-title")).toContainText(projectChannel.name);
});

test("late group results preserve the person selected with the keyboard", async ({ page }) => {
  const { projectChannel } = await seedWorkspaceFixture(page);
  const pending = deferred();
  await page.route("**/api/groups?view=mentions", async route => {
    await pending.promise;
    await route.fulfill({ json: { groups: [{ id: "g1", provider: "echo", name: "Late Group", handle: "late" }] } });
  });
  await page.goto("/channels/" + projectChannel.name);
  const editor = page.getByTestId("composer-editor");
  await editor.pressSequentially("@");
  await expect(page.locator(".mention-item").nth(1)).toBeVisible();
  await editor.press("ArrowDown");
  const selected = await page.locator(".mention-item.active .mi-name").innerText();
  pending.resolve();
  await expect(page.locator(".mention-item").getByText("Late Group")).toBeVisible();
  expect(await page.locator(".mention-item.active .mi-name").innerText()).toBe(selected);
  await editor.press("Enter");
  await expect(editor.locator("[data-user-mention]")).toHaveCount(1);
});
