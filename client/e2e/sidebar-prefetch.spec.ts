import { expect, test } from "@playwright/test";
import { channelRow, seedWorkspaceFixture } from "./helpers.js";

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
