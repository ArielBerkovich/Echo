import { expect, test } from "@playwright/test";
import { channelRow, messageById, messageByText, requestAsToken, seedWorkspaceFixture, threadPanel, uniqueSuffix, uploadAsToken } from "./helpers.js";

let fixture: Awaited<ReturnType<typeof seedWorkspaceFixture>>;

test.beforeEach(async ({ page }) => {
  fixture = await seedWorkspaceFixture(page);
});

test("explains and rejects an eleventh message attachment before uploading", async ({ page }) => {
  let uploadRequests = 0;
  await page.route("**/api/uploads", async (route) => {
    uploadRequests += 1;
    await route.continue();
  });
  await page.goto("/");

  const files = Array.from({ length: 11 }, (_, index) => ({
    name: `attachment-${index + 1}.txt`,
    mimeType: "text/plain",
    buffer: Buffer.from(`attachment ${index + 1}`, "utf8"),
  }));
  await page.getByTestId("composer-attachments").setInputFiles(files);

  await expect(page.getByTestId("channel-error")).toContainText(
    "A message can have up to 10 attachments"
  );
  await expect(page.locator(".pending-att")).toHaveCount(0);
  expect(uploadRequests).toBe(0);
});

test("opens the image editor with localized controls and supports crop and undo/redo", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("composer-attachments").setInputFiles({
    name: "editor-fixture.png",
    mimeType: "image/png",
    // A small valid PNG keeps this test independent of external image assets.
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  });

  await page.getByRole("button", { name: "Edit image" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit image" });
  await expect(dialog).toBeVisible();
  const originalTheme = await page.evaluate(() => document.documentElement.dataset.theme);
  const editorBackground = async (theme) => {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    return dialog.evaluate((element) => getComputedStyle(element).backgroundColor);
  };
  expect(await editorBackground("dracula")).toBe(await editorBackground("nord"));
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, originalTheme);
  await expect(dialog.getByRole("button", { name: "Undo" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Redo" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Select" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Pen" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Text" })).toBeVisible();

  await dialog.getByRole("button", { name: "Rectangle" }).click();
  await expect(dialog.getByRole("button", { name: "Undo" })).toBeEnabled();
  await page.keyboard.press("Control+z");
  await expect(dialog.getByRole("button", { name: "Redo" })).toBeEnabled();
  await page.keyboard.press("Control+Shift+z");
  await expect(dialog.getByRole("button", { name: "Redo" })).toBeDisabled();

  await dialog.getByRole("button", { name: "Crop" }).click();
  await expect(dialog.getByRole("button", { name: "Cancel crop" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Apply crop" })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel crop" }).click();
  await expect(dialog.getByRole("button", { name: "Apply crop" })).toHaveCount(0);

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
});

test("translates image editor controls into Hebrew", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("echo.language", "he"));
  await page.goto("/");
  await page.getByTestId("composer-attachments").setInputFiles({
    name: "editor-hebrew-fixture.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  });

  await page.getByRole("button", { name: "עריכת תמונה" }).click();
  const dialog = page.getByRole("dialog", { name: "עריכת תמונה" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "בחירה" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "עט" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "ביטול הפעולה" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "ביצוע מחדש" })).toBeDisabled();
  await expect.poll(() => dialog.getByRole("button", { name: "ביטול הפעולה" }).locator("svg").evaluate((element) => getComputedStyle(element).transform)).toBe("matrix(-1, 0, 0, 1, 0, 0)");
  await expect.poll(() => dialog.getByRole("button", { name: "ביצוע מחדש" }).locator("svg").evaluate((element) => getComputedStyle(element).transform)).toBe("matrix(-1, 0, 0, 1, 0, 0)");
  await dialog.getByRole("button", { name: "ביטול", exact: true }).click();
});

test("keeps code attachments compact until expanded and highlights them full-screen", async ({ page }) => {
  const attachment = (await uploadAsToken(page, fixture.alice.token, {
    name: "preview.ts",
    mimeType: "text/typescript",
    buffer: Buffer.from(
      [
        "interface User {",
        "  name: string;",
        "}",
        "",
        "const greeting = (user: User): string => `Hello ${user.name}`;",
      ].join("\n"),
      "utf8"
    ),
  })).attachments[0];
  const created = await requestAsToken(page, fixture.alice.token, "/messages/upsert", {
    method: "POST",
    body: {
      channelId: fixture.generalChannel.id,
      body: `Code attachment preview ${uniqueSuffix("message")}`,
      attachments: [attachment],
    },
  });

  await page.goto("/");
  await channelRow(page, "general").click();
  const message = messageById(page, created.message.id);
  const card = page.getByTestId(`text-attachment-${attachment.key}`);
  await expect(message).toBeVisible();
  await expect(card).toBeVisible();

  const headerChildren = await card.locator(":scope > .att-text-head > *").evaluateAll((nodes) =>
    nodes.map((node) => node.className)
  );
  expect(headerChildren).toEqual(["att-text-toggle", "att-text-action att-text-download", "att-text-action att-text-open att-text-header-open"]);
  await expect(card.locator(".att-text-toggle")).toHaveAttribute("aria-expanded", "false");
  await expect(card.locator(".att-text-preview")).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Download file" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Open full-screen preview of preview.ts" })).toBeVisible();

  await card.locator(".att-text-toggle").click();
  await expect(card.locator(".att-text-toggle")).toHaveAttribute("aria-expanded", "true");
  await expect(card.locator(".att-text-preview")).toContainText("interface User");
  await expect(card.locator(".att-text-preview .hljs-keyword")).toHaveCount(0);

  await card.getByRole("button", { name: "Open full-screen preview of preview.ts" }).click();
  const dialog = page.getByRole("dialog", { name: "Preview preview.ts" });
  await expect(dialog).toBeVisible();
  const originalTheme = await page.evaluate(() => document.documentElement.dataset.theme);
  const previewBackground = async (theme) => {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    return dialog.evaluate((element) => getComputedStyle(element).backgroundColor);
  };
  expect(await previewBackground("dracula")).toBe(await previewBackground("nord"));
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, originalTheme);
  await expect(dialog.locator(".text-viewer-content")).toContainText("const greeting");
  await expect(dialog.locator(".text-viewer-content .hljs-keyword").first()).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Download file" })).toBeVisible();

  for (const control of [
    dialog.getByRole("button", { name: "Download file" }),
    dialog.getByRole("button", { name: "Close preview" }),
  ]) {
    await control.hover();
    const tooltip = page.locator(".echo-tooltip");
    await expect(tooltip).toBeVisible();
    const tooltipBox = await tooltip.boundingBox();
    expect(tooltipBox.y).toBeGreaterThanOrEqual(0);
    await page.mouse.move(0, 0);
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("opens a CSV attachment from its compact header and closes on backdrop click", async ({ page }) => {
  const attachment = (await uploadAsToken(page, fixture.alice.token, {
    name: "report.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name,total\nEcho,42\n", "utf8"),
  })).attachments[0];
  const created = await requestAsToken(page, fixture.alice.token, "/messages/upsert", {
    method: "POST",
    body: {
      channelId: fixture.generalChannel.id,
      body: `CSV attachment preview ${uniqueSuffix("message")}`,
      attachments: [attachment],
    },
  });

  await page.goto("/");
  await channelRow(page, "general").click();
  const message = messageById(page, created.message.id);
  const card = page.getByTestId(`text-attachment-${attachment.key}`);
  await expect(message).toBeVisible();
  await card.getByRole("button", { name: "Open full-screen preview of report.csv" }).click();

  const dialog = page.getByRole("dialog", { name: "Preview report.csv" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".text-viewer-content")).toContainText("Echo,42");
  await page.locator(".text-viewer-backdrop").click({ position: { x: 4, y: 4 } });
  await expect(dialog).toBeHidden();
});

test("keeps Files available and jumps duplicate filenames to their own messages", async ({ page }) => {
  await page.goto(`/channels/${fixture.projectChannel.id}`);
  await expect(page.getByTestId("channel-files")).toBeVisible();

  const name = `duplicate-dragged-${fixture.suffix}.txt`;
  const firstAttachment = (await uploadAsToken(page, fixture.alice.token, {
    name,
    mimeType: "text/plain",
    buffer: Buffer.from("first duplicate", "utf8"),
  })).attachments[0];
  const first = await requestAsToken(page, fixture.alice.token, "/messages/upsert", {
    method: "POST",
    body: {
      channelId: fixture.generalChannel.id,
      body: `First duplicate attachment ${fixture.suffix}`,
      attachments: [firstAttachment],
    },
  });
  const secondAttachment = (await uploadAsToken(page, fixture.alice.token, {
    name,
    mimeType: "text/plain",
    buffer: Buffer.from("second duplicate", "utf8"),
  })).attachments[0];
  const second = await requestAsToken(page, fixture.alice.token, "/messages/upsert", {
    method: "POST",
    body: {
      channelId: fixture.generalChannel.id,
      body: `Second duplicate attachment ${fixture.suffix}`,
      attachments: [secondAttachment],
    },
  });

  await page.goto(`/channels/${fixture.generalChannel.id}`);
  await page.getByTestId("channel-files").click();
  const rows = page.locator(".file-row").filter({ has: page.locator("strong", { hasText: name }) });
  await expect(rows).toHaveCount(2);

  // Files are newest-first, so the second row is the first uploaded message.
  await rows.nth(1).getByRole("button", { name: `Jump to the message containing ${name}` }).click();
  await expect(page).toHaveURL(new RegExp(`message=${first.message.id}`));
  await expect(messageById(page, first.message.id)).toBeVisible();

  await page.getByTestId("channel-files").click();
  const refreshedRows = page.locator(".file-row").filter({ has: page.locator("strong", { hasText: name }) });
  await refreshedRows.nth(0).getByRole("button", { name: `Jump to the message containing ${name}` }).click();
  await expect(page).toHaveURL(new RegExp(`message=${second.message.id}`));
  await expect(messageById(page, second.message.id)).toBeVisible();
});

test("focuses and navigates the files panel search with the keyboard", async ({ page }) => {
  const testSuffix = uniqueSuffix("files-keyboard");
  const prefixName = `${testSuffix}-report.txt`;
  const embeddedName = `notes-${testSuffix}.txt`;
  const [prefixAttachment, embeddedAttachment] = await Promise.all([
    uploadAsToken(page, fixture.alice.token, {
      name: prefixName,
      mimeType: "text/plain",
      buffer: Buffer.from("prefix file", "utf8"),
    }),
    uploadAsToken(page, fixture.alice.token, {
      name: embeddedName,
      mimeType: "text/plain",
      buffer: Buffer.from("embedded file", "utf8"),
    }),
  ]).then((uploads) => uploads.map((upload) => upload.attachments[0]));

  const [prefixMessage, embeddedMessage] = await Promise.all([
    requestAsToken(page, fixture.alice.token, "/messages/upsert", {
      method: "POST",
      body: { channelId: fixture.generalChannel.id, body: "Prefix file message", attachments: [prefixAttachment] },
    }),
    requestAsToken(page, fixture.alice.token, "/messages/upsert", {
      method: "POST",
      body: { channelId: fixture.generalChannel.id, body: "Embedded file message", attachments: [embeddedAttachment] },
    }),
  ]);

  await page.goto(`/channels/${fixture.generalChannel.id}`);
  await page.getByTestId("channel-files").click();
  const panel = page.getByTestId("files-panel");
  const search = panel.getByRole("textbox", { name: "Search files" });
  await expect(search).toBeFocused();
  await search.fill(testSuffix);

  const rows = panel.locator(".file-row");
  const matchingRows = rows.filter({ hasText: testSuffix });
  await expect(matchingRows).toHaveCount(2);
  await expect(matchingRows.nth(0).locator("strong")).toHaveText(prefixName);
  await expect(matchingRows.nth(0)).toHaveClass(/active/);
  await search.press("ArrowDown");
  await expect(matchingRows.nth(1)).toHaveClass(/active/);
  await search.press("Enter");
  await expect(page).toHaveURL(new RegExp(`message=${embeddedMessage.message.id}`));
  await expect(messageById(page, embeddedMessage.message.id)).toBeVisible();
  expect(prefixMessage.message.id).not.toBe(embeddedMessage.message.id);
});

test("cancelling a thread edit does not leave its attachments in the reply", async ({ page }) => {
  const root = fixture.messages.threadRoot;
  const { attachments } = await uploadAsToken(page, fixture.alice.token, {
    name: "already-sent.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("already sent", "utf8"),
  });
  const { message: reply } = await requestAsToken(page, fixture.alice.token, "/messages/upsert", {
    method: "POST",
    body: {
      channelId: fixture.projectChannel.id,
      parentId: root.id,
      body: `Reply with a file ${uniqueSuffix("thread")}`,
      attachments,
    },
  });
  await page.goto(`/channels/${fixture.projectChannel.id}`);
  await page.getByTestId(`message-${root.id}-reply-count`).click();
  const panel = threadPanel(page);
  const pending = panel.locator(".pending-att");
  await panel.getByTestId(`message-${reply.id}`).hover();
  await page.getByTestId(`message-${reply.id}-actions`).getByTitle("More message actions").click();
  await page.getByRole("menuitem", { name: "Edit message" }).click();
  await expect(pending).toHaveCount(1);

  await panel.getByTestId("composer-editing").getByRole("button", { name: "Cancel" }).click();

  await expect(panel.getByTestId("composer-editing")).toHaveCount(0);
  await expect(panel.getByTestId("composer-editor")).toHaveText("");
  await expect(pending).toHaveCount(0);
  await expect(panel.getByTestId("composer-send")).toBeDisabled();
  await expect(panel.getByTestId(`message-${reply.id}`)).toContainText("already-sent.txt");
});

test.describe("unsent attachments", () => {
  const image = {
    name: "draft-image.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  };
  const file = { name: "draft-notes.txt", mimeType: "text/plain", buffer: Buffer.from("draft notes", "utf8") };

  test("stay with their conversation when switching channels", async ({ page }) => {
    await page.goto(`/channels/${fixture.generalChannel.id}`);
    const body = `Draft with files ${uniqueSuffix("draft")}`;
    const editor = page.getByTestId("composer-editor");
    const pending = page.locator(".pending-att");
    await editor.fill(body);
    await page.getByTestId("composer-attachments").setInputFiles([image, file]);
    await expect(pending).toHaveCount(2);
    await expect(page.getByTestId("composer-send")).toBeEnabled();

    await channelRow(page, fixture.projectChannel.name).click();
    await expect(page.getByTestId("channel-title")).toContainText(fixture.projectChannel.name);
    await expect(pending).toHaveCount(0);

    await channelRow(page, "general").click();
    await expect(editor).toHaveText(body);
    await expect(pending).toHaveCount(2);
    await expect.poll(() => pending.locator(`img[alt="${image.name}"]`).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
    await expect(page.locator(".pending-file-name")).toHaveText(file.name);

    await page.getByTestId("composer-send").click();
    await expect(messageByText(page, body)).toHaveCount(1);
    await expect(messageByText(page, body).locator(`img[alt="${image.name}"]`)).toBeVisible();
    await expect(messageByText(page, body)).toContainText(file.name);
    await expect(pending).toHaveCount(0);

    await channelRow(page, fixture.projectChannel.name).click();
    await channelRow(page, "general").click();
    await expect(pending).toHaveCount(0);
  });

  test("finish uploading while another channel is open", async ({ page }) => {
    let releaseUpload = () => {};
    const uploadHeld = new Promise<void>((resolve) => { releaseUpload = resolve; });
    await page.route("**/api/uploads", async (route) => {
      await uploadHeld;
      await route.continue();
    });
    await page.goto(`/channels/${fixture.generalChannel.id}`);
    const pending = page.locator(".pending-att:not(.uploading)");
    const uploading = page.locator(".pending-att.uploading");
    await page.getByTestId("composer-attachments").setInputFiles(file);
    await expect(uploading).toBeVisible();

    await channelRow(page, fixture.projectChannel.name).click();
    await expect(page.getByTestId("channel-title")).toContainText(fixture.projectChannel.name);
    await expect(uploading).toHaveCount(0);

    // Returning early still shows the upload and blocks an incomplete send.
    await channelRow(page, "general").click();
    await expect(uploading).toBeVisible();
    await expect(page.getByTestId("composer-send")).toBeDisabled();

    await channelRow(page, fixture.projectChannel.name).click();
    await expect(uploading).toHaveCount(0);
    const uploaded = page.waitForResponse("**/api/uploads");
    releaseUpload();
    await uploaded;

    await channelRow(page, "general").click();
    await expect(pending).toHaveCount(1);
    await expect(page.getByTestId("composer-send")).toBeEnabled();
    await page.getByTestId("composer-send").click();
    await expect(page.locator(".message").filter({ hasText: file.name }).last()).toBeVisible();
    await expect(pending).toHaveCount(0);
  });

  test("survive editing another message", async ({ page }) => {
    await page.goto(`/channels/${fixture.generalChannel.id}`);
    const sent = `Edit target ${uniqueSuffix("draft")}`;
    const draft = "Draft waiting under an edit";
    const editor = page.getByTestId("composer-editor");
    const pending = page.locator(".pending-att");
    await editor.fill(sent);
    await editor.press("Enter");
    const message = messageByText(page, sent);
    await expect(message).toBeVisible();

    await editor.fill(draft);
    await page.getByTestId("composer-attachments").setInputFiles(file);
    await expect(pending).toHaveCount(1);
    await expect(page.getByTestId("composer-send")).toBeEnabled();

    await message.hover();
    await page.getByTestId(/-actions$/).getByTitle("More message actions").click();
    await page.getByRole("menuitem", { name: "Edit message" }).click();
    await expect(page.getByTestId("composer-editing")).toBeVisible();
    await expect(pending).toHaveCount(0);
    await editor.fill(`${sent} updated`);
    await page.getByTestId("composer-send").click();

    await expect(message).toContainText("updated");
    await expect(message).not.toContainText(file.name);
    await expect(editor).toHaveText(draft);
    await expect(page.locator(".pending-file-name")).toHaveText(file.name);
  });
});
