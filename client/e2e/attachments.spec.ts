import { expect, test } from "@playwright/test";
import { channelRow, dmRow, messageById, messageByText, openLocalAuth, requestAsToken, seedWorkspaceFixture, threadPanel, uniqueSuffix, uploadAsToken } from "./helpers.js";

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

  test("keeps direct-message and new-message attachments independent", async ({ page }) => {
    await page.goto(`/dms/${fixture.bob.username}`);
    await page.getByTestId("composer-attachments").setInputFiles(file);
    await expect(page.getByTestId("composer-send")).toBeEnabled();
    await page.getByTestId("rail-home").click();
    await channelRow(page, "general").click();
    await expect(page.locator(".pending-att")).toHaveCount(0);

    await page.getByTestId("start-dm").click();
    const modal = page.getByTestId("new-message-modal");
    await modal.getByTestId("new-message-search-input").fill(fixture.bob.username);
    await modal.getByTestId(`new-message-user-${fixture.bob.username}`).click();
    await expect(modal.getByTestId("composer-editor")).toHaveAttribute("contenteditable", "true");
    await modal.getByTestId("composer-attachments").setInputFiles(image);
    await expect(modal.getByTestId("composer-send")).toBeEnabled();
    await modal.getByRole("button", { name: "Close", exact: true }).click();
    await expect(modal).toHaveCount(0);

    await page.getByTestId("rail-dms").click();
    await dmRow(page, fixture.bob.displayName).locator(".dm-open").click();
    await expect(page.locator(".pending-file-name")).toHaveText(file.name);
    await page.getByTestId("start-dm").click();
    await expect(modal.locator(`img[alt="${image.name}"]`)).toBeVisible();
    await expect(modal.locator(".pending-file-name")).toHaveCount(0);
  });

  test("blocks sending until overlapping uploads finish", async ({ page }) => {
    let releaseFirst = () => {};
    const firstHeld = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let uploads = 0;
    await page.route("**/api/uploads", async (route) => {
      if (++uploads === 1) await firstHeld;
      await route.continue();
    });
    await page.goto(`/channels/${fixture.generalChannel.id}`);
    const input = page.getByTestId("composer-attachments");
    await input.setInputFiles(file);
    await expect(page.locator(".pending-att.uploading")).toBeVisible();
    await expect.poll(() => uploads).toBe(1);
    const secondCompleted = page.waitForResponse("**/api/uploads");
    await input.setInputFiles(image);
    await secondCompleted;
    await expect(page.getByRole("button", { name: "Edit image" })).toBeEnabled();
    await expect(page.getByTestId("composer-send")).toBeDisabled();
    await expect(page.getByTestId("composer-send-options")).toBeDisabled();
    releaseFirst();
    await expect(page.getByTestId("composer-send")).toBeEnabled();
    await expect(page.locator(".pending-att")).toHaveCount(2);
  });

  test("does not restore a removed file when its upload finishes", async ({ page }) => {
    let releaseUpload = () => {};
    const uploadHeld = new Promise<void>((resolve) => { releaseUpload = resolve; });
    await page.route("**/api/uploads", async (route) => {
      await uploadHeld;
      await route.continue();
    });
    await page.goto(`/channels/${fixture.generalChannel.id}`);
    await page.getByTestId("composer-attachments").setInputFiles(image);
    await expect(page.locator(".pending-att.uploading")).toBeVisible();
    await page.locator(".pending-remove").click();
    await expect(page.locator(".pending-att")).toHaveCount(0);
    await channelRow(page, fixture.projectChannel.name).click();
    const uploaded = page.waitForResponse("**/api/uploads");
    releaseUpload();
    await uploaded;
    await channelRow(page, "general").click();
    await expect(page.locator(".pending-att")).toHaveCount(0);
    await expect(page.getByTestId("composer-send")).toBeDisabled();
  });

  test("clears in-memory attachments on reload while keeping draft text", async ({ page }) => {
    await page.goto(`/channels/${fixture.generalChannel.id}`);
    const draft = uniqueSuffix("Reload draft");
    await page.getByTestId("composer-editor").fill(draft);
    await page.getByTestId("composer-attachments").setInputFiles(file);
    await expect(page.getByTestId("composer-send")).toBeEnabled();
    await expect(page.locator(".pending-att.uploading")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("composer-editor")).toHaveText(draft);
    await expect(page.locator(".pending-att")).toHaveCount(0);
  });

  test("clears all attachment drafts on logout, even with an upload in flight", async ({ page }) => {
    await page.goto(`/channels/${fixture.generalChannel.id}`);
    await page.getByTestId("composer-attachments").setInputFiles(file);
    await expect(page.getByTestId("composer-send")).toBeEnabled();
    await channelRow(page, fixture.projectChannel.name).click();

    let releaseUpload = () => {};
    const uploadHeld = new Promise<void>((resolve) => { releaseUpload = resolve; });
    let responseReady = false;
    let completeUpload = () => {};
    const uploadCompleted = new Promise<void>((resolve) => { completeUpload = resolve; });
    await page.route("**/api/uploads", async (route) => {
      const response = await route.fetch();
      responseReady = response.ok();
      await uploadHeld;
      try {
        await route.fulfill({ response });
      } catch {
        // A document navigation during sign-in may abort the old request.
      } finally {
        completeUpload();
      }
    });
    await page.getByTestId("composer-attachments").setInputFiles(image);
    await expect(page.locator(".pending-att.uploading")).toBeVisible();
    await expect.poll(() => responseReady).toBe(true);
    await page.getByTestId("rail-logout").click();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await openLocalAuth(page);
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();

    await page.getByLabel("Username").fill(fixture.alice.username);
    await page.getByTestId("auth-password").fill(fixture.alice.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByTestId("rail-logout")).toBeVisible();
    await channelRow(page, "general").click();
    await expect(page.locator(".pending-att")).toHaveCount(0);
    await channelRow(page, fixture.projectChannel.name).click();
    await expect(page.locator(".pending-att")).toHaveCount(0);
    releaseUpload();
    await uploadCompleted;
    await expect(page.locator(".pending-att")).toHaveCount(0);
    await expect(page.getByTestId("composer-send")).toBeDisabled();
  });

  test("finishes an image edit in the background and preserves the edited preview", async ({ page }) => {
    await page.goto(`/channels/${fixture.generalChannel.id}`);
    await page.getByTestId("composer-attachments").setInputFiles(image);
    await expect(page.getByTestId("composer-send")).toBeEnabled();
    const preview = page.locator(".pending-att img");
    const originalSrc = await preview.getAttribute("src");

    let releaseUpload = () => {};
    const uploadHeld = new Promise<void>((resolve) => { releaseUpload = resolve; });
    await page.route("**/api/uploads", async (route) => {
      await uploadHeld;
      await route.continue();
    });
    await page.getByRole("button", { name: "Edit image" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit image" });
    await dialog.getByRole("button", { name: "Rectangle" }).click();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator(".pending-att.uploading")).toHaveCount(1);
    await dialog.getByRole("button", { name: "Cancel" }).click();

    await channelRow(page, fixture.projectChannel.name).click();
    await expect(page.locator(".pending-att")).toHaveCount(0);
    await channelRow(page, "general").click();
    await expect(preview).toHaveAttribute("src", originalSrc!);
    await expect(page.getByTestId("composer-send")).toBeDisabled();
    releaseUpload();
    await expect(page.getByTestId("composer-send")).toBeEnabled();
    await expect(preview).toHaveAttribute("alt", "draft-image.jpg");
    const editedSrc = await preview.getAttribute("src");
    expect(editedSrc).toMatch(/^blob:/);
    expect(editedSrc).not.toBe(originalSrc);
    await channelRow(page, fixture.projectChannel.name).click();
    await channelRow(page, "general").click();
    await expect(preview).toHaveAttribute("src", editedSrc!);
    await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  });

  test("retains attachments after a failed schedule and clears them on success", async ({ page }) => {
    let attempts = 0;
    await page.route("**/api/scheduled", async (route) => {
      if (route.request().method() === "POST" && ++attempts === 1) {
        return route.fulfill({ status: 503, json: { error: "Schedule failed" } });
      }
      await route.continue();
    });
    await page.goto(`/channels/${fixture.projectChannel.id}`);
    const draft = uniqueSuffix("Scheduled draft");
    const editor = page.getByTestId("composer-editor");
    await editor.fill(draft);
    await page.getByTestId("composer-attachments").setInputFiles(file);
    await expect(page.getByTestId("composer-send")).toBeEnabled();
    await page.getByTestId("composer-send-options").click();
    await page.getByRole("button", { name: /Tomorrow, 09:00/ }).click();
    await expect(page.getByTestId("channel-error")).toContainText("Something went wrong on our end");
    await channelRow(page, "general").click();
    await channelRow(page, fixture.projectChannel.name).click();
    await expect(editor).toHaveText(draft);
    await expect(page.locator(".pending-file-name")).toHaveText(file.name);

    await page.getByTestId("composer-send-options").click();
    const scheduled = page.waitForResponse((response) => response.url().endsWith("/api/scheduled") &&
      response.request().method() === "POST" && response.status() === 201);
    await page.getByRole("button", { name: /Tomorrow, 09:00/ }).click();
    const { scheduled: created } = await (await scheduled).json();
    expect(created.attachments).toHaveLength(1);
    expect(created.attachments[0].name).toBe(file.name);
    await expect(page.locator(".pending-att")).toHaveCount(0);
    await expect(editor).toHaveText("");
    await requestAsToken(page, fixture.alice.token, `/scheduled/${created.id}`, { method: "DELETE" });
    await channelRow(page, "general").click();
    await channelRow(page, fixture.projectChannel.name).click();
    await expect(page.locator(".pending-att")).toHaveCount(0);
  });

  test("a background schedule only clears the submitted draft", async ({ page }) => {
    let releaseSchedule = () => {};
    const scheduleHeld = new Promise<void>((resolve) => { releaseSchedule = resolve; });
    await page.route("**/api/scheduled", async (route) => {
      if (route.request().method() === "POST") await scheduleHeld;
      await route.continue();
    });
    await page.goto(`/channels/${fixture.projectChannel.id}`);
    const editor = page.getByTestId("composer-editor");
    await editor.fill("Scheduled version");
    await page.getByTestId("composer-attachments").setInputFiles(file);
    await expect(page.getByTestId("composer-send")).toBeEnabled();
    await page.getByTestId("composer-send-options").click();
    const submitted = page.waitForRequest((request) => request.url().endsWith("/api/scheduled") && request.method() === "POST");
    await page.getByRole("button", { name: /Tomorrow, 09:00/ }).click();
    await submitted;

    await channelRow(page, "general").click();
    await channelRow(page, fixture.projectChannel.name).click();
    await editor.fill("Next draft");
    await page.getByTestId("composer-attachments").setInputFiles(image);
    await expect(page.locator(".pending-att.uploading")).toHaveCount(0);
    await expect(page.getByTestId("composer-send")).toBeDisabled();
    const scheduled = page.waitForResponse((response) => response.url().endsWith("/api/scheduled") &&
      response.request().method() === "POST" && response.status() === 201);
    releaseSchedule();
    const { scheduled: created } = await (await scheduled).json();
    expect(created.attachments).toHaveLength(1);
    expect(created.attachments[0].name).toBe(file.name);
    await expect(page.locator(".pending-file-name")).toHaveCount(0);
    await expect(page.locator(`.pending-att img[alt="${image.name}"]`)).toBeVisible();
    await expect(editor).toHaveText("Next draft");
    await requestAsToken(page, fixture.alice.token, `/scheduled/${created.id}`, { method: "DELETE" });
  });

  test("keeps the draft until a send is acknowledged and permits a failed send to be retried", async ({ page }) => {
    let attempts = 0;
    let releaseRejection = () => {};
    const rejectionHeld = new Promise<void>((resolve) => { releaseRejection = resolve; });
    let retryId: string | undefined;
    let releaseSuccess = () => {};
    const successHeld = new Promise<void>((resolve) => { releaseSuccess = resolve; });
    await page.routeWebSocket("**/socket.io/**", (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => {
        const send = typeof message === "string" && /^42(\d+)\["message:send",/.exec(message);
        if (send && ++attempts === 1) {
          void rejectionHeld.then(() => socket.send(`43${send[1]}[{"error":"Message rejected"}]`));
          return;
        }
        if (send) retryId = send[1];
        server.send(message);
      });
      server.onMessage((message) => {
        if (retryId && typeof message === "string" && message.startsWith(`43${retryId}[`)) {
          void successHeld.then(() => socket.send(message));
          return;
        }
        socket.send(message);
      });
    });
    await page.goto(`/channels/${fixture.generalChannel.id}`);
    const draft = uniqueSuffix("Send retry");
    const editor = page.getByTestId("composer-editor");
    await editor.fill(draft);
    await page.getByTestId("composer-attachments").setInputFiles(file);
    await expect(page.getByTestId("composer-send")).toBeEnabled();
    await page.getByTestId("composer-send").click();
    await expect.poll(() => attempts).toBe(1);
    await channelRow(page, fixture.projectChannel.name).click();
    await channelRow(page, "general").click();
    await expect(editor).toHaveText(draft);
    await expect(page.locator(".pending-file-name")).toHaveText(file.name);
    await expect(page.getByTestId("composer-send")).toBeDisabled();

    releaseRejection();
    await expect(page.getByTestId("channel-error")).toContainText("Message rejected");
    await expect(page.getByTestId("composer-send")).toBeEnabled();
    await expect(editor).toHaveText(draft);
    await expect(page.locator(".pending-file-name")).toHaveText(file.name);
    await page.getByTestId("composer-send").click();
    await expect(messageByText(page, draft)).toHaveCount(1);
    await expect(messageByText(page, draft)).toContainText(file.name);
    await channelRow(page, fixture.projectChannel.name).click();
    await channelRow(page, "general").click();
    await expect(page.getByTestId("composer-send")).toBeDisabled();
    await expect(page.locator(".pending-file-name")).toHaveText(file.name);
    releaseSuccess();
    await expect(page.locator(".pending-att")).toHaveCount(0);
    await expect(editor).toHaveText("");
    expect(attempts).toBe(2);
  });

  test("reports a failed background upload in its original conversation", async ({ page }) => {
    let releaseUpload = () => {};
    const uploadHeld = new Promise<void>((resolve) => { releaseUpload = resolve; });
    await page.route("**/api/uploads", async (route) => {
      await uploadHeld;
      await route.fulfill({ status: 500, json: { error: "Draft upload failed" } });
    });
    await page.goto(`/channels/${fixture.generalChannel.id}`);
    await page.getByTestId("composer-attachments").setInputFiles(file);
    await expect(page.locator(".pending-att.uploading")).toBeVisible();

    await channelRow(page, fixture.projectChannel.name).click();
    const failed = page.waitForResponse("**/api/uploads");
    releaseUpload();
    await failed;
    await expect(page.getByTestId("channel-error")).toHaveCount(0);

    await channelRow(page, "general").click();
    await expect(page.getByTestId("channel-error")).toContainText("Something went wrong on our end");
    await expect(page.locator(".pending-att")).toHaveCount(0);
    await expect(page.getByTestId("composer-send")).toBeDisabled();
  });

  test("reports a failed upload when its thread is reopened", async ({ page }) => {
    const root = fixture.messages.threadRoot;
    let releaseUpload = () => {};
    const uploadHeld = new Promise<void>((resolve) => { releaseUpload = resolve; });
    await page.route("**/api/uploads", async (route) => {
      await uploadHeld;
      await route.fulfill({ status: 503, json: { error: "Thread upload failed" } });
    });
    await page.goto(`/channels/${fixture.projectChannel.id}`);
    const openThread = page.getByTestId(`message-${root.id}-reply-count`);
    await openThread.click();
    const panel = threadPanel(page);
    await panel.getByTestId("composer-attachments").setInputFiles(file);
    await expect(panel.locator(".pending-att.uploading")).toBeVisible();
    await panel.getByTestId("thread-close").click();
    const failed = page.waitForResponse("**/api/uploads");
    releaseUpload();
    await failed;
    await expect(page.getByTestId("channel-error")).toHaveCount(0);

    let releaseThread = () => {};
    const threadHeld = new Promise<void>((resolve) => { releaseThread = resolve; });
    await page.route(`**/api/channels/${fixture.projectChannel.id}/messages/${root.id}/thread`, async (route) => {
      await threadHeld;
      await route.continue();
    });
    await openThread.click();
    await expect(panel.locator(".error")).toContainText("Something went wrong on our end");
    releaseThread();
    await expect(messageById(panel, fixture.messages.threadReply.id)).toBeVisible();
    await expect(panel.locator(".error")).toContainText("Something went wrong on our end");
    await expect(panel.locator(".pending-att")).toHaveCount(0);
  });

  test("keeps simultaneous channel and thread drafts isolated through edits and sends", async ({ page }) => {
    const root = fixture.messages.threadRoot;
    const { message: reply } = await requestAsToken(page, fixture.alice.token, "/messages/upsert", {
      method: "POST",
      body: { channelId: fixture.projectChannel.id, parentId: root.id, body: uniqueSuffix("reply") },
    });
    const { message: otherRoot } = await requestAsToken(page, fixture.alice.token, "/messages/upsert", {
      method: "POST",
      body: { channelId: fixture.projectChannel.id, body: uniqueSuffix("Other thread") },
    });
    await requestAsToken(page, fixture.alice.token, "/messages/upsert", {
      method: "POST",
      body: { channelId: fixture.projectChannel.id, parentId: otherRoot.id, body: uniqueSuffix("Other reply") },
    });
    await page.goto(`/channels/${fixture.projectChannel.id}`);
    const main = page.locator(".channel-main");
    const mainDraft = uniqueSuffix("Main draft");
    const threadDraft = uniqueSuffix("Thread draft");
    await main.getByTestId("composer-editor").fill(mainDraft);
    await main.getByTestId("composer-attachments").setInputFiles(image);
    await expect(main.getByTestId("composer-send")).toBeEnabled();

    await page.getByTestId(`message-${root.id}-reply-count`).click();
    const panel = threadPanel(page);
    await expect(panel.locator(".pending-att")).toHaveCount(0);
    await panel.getByTestId("composer-editor").fill(threadDraft);
    await panel.getByTestId("composer-attachments").setInputFiles(file);
    await expect(panel.getByTestId("composer-send")).toBeEnabled();
    await expect(main.locator(`img[alt="${image.name}"]`)).toBeVisible();
    await expect(panel.locator(".pending-file-name")).toHaveText(file.name);

    await messageById(panel, reply.id).hover();
    await page.getByTestId(`message-${reply.id}-actions`).getByTitle("More message actions").click();
    await page.getByRole("menuitem", { name: "Edit message" }).click();
    await expect(panel.locator(".pending-att")).toHaveCount(0);
    // Switching directly to another thread also abandons the current edit.
    await main.getByTestId(`message-${otherRoot.id}-reply-count`).click();
    await expect(panel.getByTestId("composer-editing")).toHaveCount(0);
    await expect(panel.getByTestId("composer-editor")).toHaveText("");
    await expect(panel.locator(".pending-att")).toHaveCount(0);
    const otherFile = { ...file, name: "other-thread.txt" };
    await panel.getByTestId("composer-attachments").setInputFiles(otherFile);
    await expect(panel.getByTestId("composer-send")).toBeEnabled();
    await main.getByTestId(`message-${root.id}-reply-count`).click();
    await expect(panel.getByTestId("composer-editor")).toHaveText(threadDraft);
    await expect(panel.locator(".pending-file-name")).toHaveText(file.name);

    await panel.getByTestId("thread-close").click();
    await expect(panel).toHaveCount(0);
    await expect(main.getByTestId("composer-editor")).toHaveText(mainDraft);
    await expect(main.locator(`img[alt="${image.name}"]`)).toBeVisible();
    await page.getByTestId(`message-${root.id}-reply-count`).click();
    await expect(panel.locator(".pending-file-name")).toHaveText(file.name);

    await channelRow(page, "general").click();
    await expect(page.locator(".pending-att")).toHaveCount(0);
    await channelRow(page, fixture.projectChannel.name).click();
    await expect(main.getByTestId("composer-editor")).toHaveText(mainDraft);
    await expect(main.locator(`img[alt="${image.name}"]`)).toBeVisible();
    await page.getByTestId(`message-${root.id}-reply-count`).click();
    await expect(panel.getByTestId("composer-editor")).toHaveText(threadDraft);
    await expect(panel.locator(".pending-file-name")).toHaveText(file.name);

    await panel.getByTestId("composer-send").click();
    await expect(messageByText(panel, threadDraft)).toContainText(file.name);
    await expect(messageByText(panel, threadDraft).locator(`img[alt="${image.name}"]`)).toHaveCount(0);
    await expect(panel.locator(".pending-att")).toHaveCount(0);
    await expect(main.getByTestId("composer-editor")).toHaveText(mainDraft);
    await expect(main.locator(`img[alt="${image.name}"]`)).toBeVisible();

    await main.getByTestId("composer-send").click();
    await expect(messageByText(main, mainDraft).locator(`img[alt="${image.name}"]`)).toBeVisible();
    await expect(messageByText(main, mainDraft)).not.toContainText(file.name);
    await expect(main.locator(".pending-att")).toHaveCount(0);

    await main.getByTestId(`message-${otherRoot.id}-reply-count`).click();
    await expect(panel.locator(".pending-file-name")).toHaveText(otherFile.name);
    await expect(panel.locator(".pending-att")).toHaveCount(1);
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
