import { expect, test } from "@playwright/test";
import { messageById, requestAsToken, seedWorkspaceFixture } from "./helpers.js";

let fixture: Awaited<ReturnType<typeof seedWorkspaceFixture>>;

test.beforeEach(async ({ page }) => {
  fixture = await seedWorkspaceFixture(page);
});

async function createMessage(page, body, parentId = undefined) {
  return requestAsToken(page, fixture.alice.token, "/messages/upsert", {
    method: "POST",
    body: {
      channelId: fixture.projectChannel.id,
      body,
      parentId,
    },
  });
}

test("shows sender details only on the first quick message in a channel", async ({ page }) => {
  const suffix = `grouped-channel-${Date.now()}`;
  await requestAsToken(page, fixture.bob.token, "/messages/upsert", {
    method: "POST",
    body: { channelId: fixture.generalChannel.id, body: `${suffix} boundary` },
  });
  const first = await requestAsToken(page, fixture.alice.token, "/messages/upsert", {
    method: "POST",
    body: { channelId: fixture.generalChannel.id, body: `${suffix} first` },
  });
  const second = await requestAsToken(page, fixture.alice.token, "/messages/upsert", {
    method: "POST",
    body: { channelId: fixture.generalChannel.id, body: `${suffix} second` },
  });

  await page.goto("/channels/general");
  const firstMessage = messageById(page, first.message.id);
  const secondMessage = messageById(page, second.message.id);
  await expect(firstMessage).toBeVisible();
  await expect(secondMessage).toBeVisible();
  await expect(firstMessage).not.toHaveClass(/grouped/);
  await expect(firstMessage.getByTestId(`message-${first.message.id}-avatar`)).toBeVisible();
  await expect(firstMessage.getByTestId(`message-${first.message.id}-author`)).toBeVisible();
  await expect(secondMessage).toHaveClass(/grouped/);
  await expect(firstMessage).toHaveCSS("padding-top", "16px");
  await expect(firstMessage).toHaveCSS("padding-bottom", "1px");
  await expect(secondMessage).toHaveCSS("padding-top", "1px");
  await expect(secondMessage.getByTestId(`message-${second.message.id}-avatar`)).toHaveCount(0);
  await expect(secondMessage.getByTestId(`message-${second.message.id}-author`)).toHaveCount(0);
});

test("shows complete date metadata on every thread message", async ({ page }) => {
  const suffix = `grouped-thread-${Date.now()}`;
  const root = await createMessage(page, `${suffix} root`);
  const firstReply = await createMessage(page, `${suffix} first reply`, root.message.id);
  const secondReply = await createMessage(page, `${suffix} second reply`, root.message.id);

  await page.goto(`/channels/${fixture.projectChannel.name}`);
  await messageById(page, root.message.id).getByTestId(`message-${root.message.id}-reply-count`).click();
  const thread = page.getByTestId("thread-panel");
  const firstReplyMessage = messageById(thread, firstReply.message.id);
  const secondReplyMessage = messageById(thread, secondReply.message.id);
  await expect(firstReplyMessage).toBeVisible();
  await expect(secondReplyMessage).toBeVisible();
  await expect(firstReplyMessage).not.toHaveClass(/grouped/);
  await expect(firstReplyMessage.getByTestId(`message-${firstReply.message.id}-avatar`)).toBeVisible();
  await expect(firstReplyMessage.getByTestId(`message-${firstReply.message.id}-author`)).toBeVisible();
  await expect(secondReplyMessage).not.toHaveClass(/grouped/);
  await expect(secondReplyMessage.getByTestId(`message-${secondReply.message.id}-avatar`)).toBeVisible();
  await expect(secondReplyMessage.getByTestId(`message-${secondReply.message.id}-author`)).toBeVisible();
  await expect(firstReplyMessage.locator(".time")).toContainText("Today");
  await expect(secondReplyMessage.locator(".time")).toContainText("Today");
});

test("long thread parents expand without truncating the timeline", async ({ page }) => {
  const root = await createMessage(page, "A long message with multiple lines of text. ".repeat(12));
  await createMessage(page, "A reply", root.message.id);
  await page.goto(`/channels/${fixture.projectChannel.name}`);
  await page.getByTestId(`message-${root.message.id}-reply-count`).click();
  const panel = page.getByTestId("thread-panel");
  const body = messageById(panel, root.message.id).getByTestId("message-body");
  const clipped = () => body.evaluate((el) => el.scrollHeight > el.clientHeight);
  await expect.poll(clipped).toBe(true);
  await panel.getByRole("button", { name: "Show full message" }).click();
  await expect.poll(clipped).toBe(false);
  await panel.getByRole("button", { name: "Show less" }).click();
  await expect.poll(clipped).toBe(true);
});

test("reaction feedback respects reduced motion and does not replay on reload", async ({ page }) => {
  const { message } = await createMessage(page, "Reaction motion");
  await page.goto(`/channels/${fixture.projectChannel.name}`);
  const target = messageById(page, message.id);
  await expect(target).toBeVisible();
  await page.evaluate(() => {
    document.addEventListener("animationstart", (event) => {
      if (event.animationName === "reaction-confirm") document.body.dataset.confirmed = "true";
    });
  });
  const react = (emoji) => requestAsToken(page, fixture.alice.token,
    `/channels/${fixture.projectChannel.id}/messages/${message.id}/reactions`,
    { method: "POST", body: { emoji } });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await react("👍");
  await expect(page.locator("body")).toHaveAttribute("data-confirmed", "true");
  await page.reload();
  await expect(target.locator(".reaction.mine")).toHaveCSS("animation-name", "none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await react("🎉");
  await expect(target.locator(".reaction.mine")).toHaveCount(2);
  await expect(target.locator(".reaction.mine").last()).toHaveCSS("animation-name", "none");
});
