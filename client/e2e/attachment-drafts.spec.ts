import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import {
  channelRow,
  deferred,
  dmRow,
  messageById,
  messageByText,
  openLocalAuth,
  requestAsToken,
  seedWorkspaceFixture,
  threadPanel,
  uniqueSuffix,
  uploadAsToken,
} from "./helpers.js";

const UPLOADS = "**/api/uploads";
const SCHEDULED = "**/api/scheduled";
const SERVER_ERROR = "Something went wrong on our end";

let fixture: Awaited<ReturnType<typeof seedWorkspaceFixture>>;

test.beforeEach(async ({ page }) => {
  fixture = await seedWorkspaceFixture(page);
});

function attachmentComposer(scope: Page | Locator) {
  const pending = scope.locator(".pending-att");
  return {
    editor: scope.getByTestId("composer-editor"),
    input: scope.getByTestId("composer-attachments"),
    send: scope.getByTestId("composer-send"),
    schedule: scope.getByTestId("composer-send-options"),
    editing: scope.getByTestId("composer-editing"),
    pending,
    uploading: scope.locator(".pending-att.uploading"),
    files: scope.locator(".pending-file-name"),
    preview: pending.locator("img"),
    image: (name: string) => pending.getByAltText(name, { exact: true }),
    remove: pending.locator(".pending-remove"),
  };
}

async function holdNextRequest(
  page: Page,
  url: string,
  { method = "POST", respond = (route: Route) => route.continue() } = {},
) {
  const requested = deferred();
  const held = deferred();
  let intercepted = false;

  await page.route(url, async (route) => {
    if (intercepted || route.request().method() !== method) {
      return route.continue();
    }
    intercepted = true;
    requested.resolve();
    await held.promise;
    await respond(route);
  });

  return { requested: requested.promise, release: held.resolve };
}

function waitForScheduledMessage(page: Page) {
  return page.waitForResponse((response) =>
    response.url().endsWith("/api/scheduled") &&
    response.request().method() === "POST" &&
    response.status() === 201
  );
}

async function scheduleTomorrow(page: Page) {
  await page.getByTestId("composer-send-options").click();
  await page.getByRole("button", { name: /Tomorrow, 09:00/ }).click();
}

async function editMessage(page: Page, message: Locator) {
  await message.hover();
  const id = await message.getAttribute("data-testid");
  await page.getByTestId(`${id}-actions`).getByTitle("More message actions").click();
  await page.getByRole("menuitem", { name: "Edit message" }).click();
}

// The first send is rejected locally. The retry reaches the server, whose
// acknowledgement is delayed until the test has checked the retained draft.
async function mockSendRetry(page: Page) {
  const rejection = deferred();
  const success = deferred();
  let attempts = 0;
  let retryId: string | undefined;

  await page.routeWebSocket("**/socket.io/**", (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const send = typeof message === "string" && /^42(\d+)\["message:send",/.exec(message);
      if (send && ++attempts === 1) {
        void rejection.promise.then(() => socket.send(`43${send[1]}[{"error":"Message rejected"}]`));
        return;
      }
      if (send) retryId = send[1];
      server.send(message);
    });
    server.onMessage((message) => {
      if (retryId && typeof message === "string" && message.startsWith(`43${retryId}[`)) {
        void success.promise.then(() => socket.send(message));
        return;
      }
      socket.send(message);
    });
  });

  return {
    attempts: () => attempts,
    rejectFirst: rejection.resolve,
    acknowledgeRetry: success.resolve,
  };
}

test.describe("attachment drafts", () => {
  const imageFile = {
    name: "draft-image.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  };
  const textFile = {
    name: "draft-notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("draft notes", "utf8"),
  };

  test.describe("conversation isolation", () => {
    test("preserves each channel draft when switching channels", async ({ page }) => {
      const composer = attachmentComposer(page);
      await page.goto(`/channels/${fixture.generalChannel.id}`);
      const body = `Draft with files ${uniqueSuffix("draft")}`;
      await composer.editor.fill(body);
      await composer.input.setInputFiles([imageFile, textFile]);
      await expect(composer.pending).toHaveCount(2);
      await expect(composer.send).toBeEnabled();

      await channelRow(page, fixture.projectChannel.name).click();
      await expect(page.getByTestId("channel-title")).toContainText(fixture.projectChannel.name);
      await expect(composer.pending).toHaveCount(0);

      await channelRow(page, "general").click();
      await expect(composer.editor).toHaveText(body);
      await expect(composer.pending).toHaveCount(2);
      await expect.poll(() => composer.image(imageFile.name).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
      await expect(composer.files).toHaveText(textFile.name);

      await composer.send.click();
      await expect(messageByText(page, body)).toHaveCount(1);
      await expect(messageByText(page, body).getByAltText(imageFile.name, { exact: true })).toBeVisible();
      await expect(messageByText(page, body)).toContainText(textFile.name);
      await expect(composer.pending).toHaveCount(0);

      await channelRow(page, fixture.projectChannel.name).click();
      await channelRow(page, "general").click();
      await expect(composer.pending).toHaveCount(0);
    });

    test("keeps direct-message and new-message drafts independent", async ({ page }) => {
      const composer = attachmentComposer(page);
      await page.goto(`/dms/${fixture.bob.username}`);
      await composer.input.setInputFiles(textFile);
      await expect(composer.send).toBeEnabled();
      await page.getByTestId("rail-home").click();
      await channelRow(page, "general").click();
      await expect(composer.pending).toHaveCount(0);

      await page.getByTestId("start-dm").click();
      const modal = page.getByTestId("new-message-modal");
      const newMessage = attachmentComposer(modal);
      await modal.getByTestId("new-message-search-input").fill(fixture.bob.username);
      await modal.getByTestId(`new-message-user-${fixture.bob.username}`).click();
      await expect(newMessage.editor).toHaveAttribute("contenteditable", "true");
      await newMessage.input.setInputFiles(imageFile);
      await expect(newMessage.send).toBeEnabled();
      await modal.getByRole("button", { name: "Close", exact: true }).click();
      await expect(modal).toHaveCount(0);

      await page.getByTestId("rail-dms").click();
      await dmRow(page, fixture.bob.displayName).locator(".dm-open").click();
      await expect(composer.files).toHaveText(textFile.name);
      await page.getByTestId("start-dm").click();
      await expect(newMessage.image(imageFile.name)).toBeVisible();
      await expect(newMessage.files).toHaveCount(0);
    });

    test("keeps simultaneous channel and thread drafts isolated through edits and sends", async ({ page }) => {
      const composer = attachmentComposer(page);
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
      const mainComposer = attachmentComposer(main);
      const mainDraft = uniqueSuffix("Main draft");
      const threadDraft = uniqueSuffix("Thread draft");
      const otherFile = { ...textFile, name: "other-thread.txt" };
      const panel = threadPanel(page);
      const thread = attachmentComposer(panel);
      const openFirstThread = main.getByTestId(`message-${root.id}-reply-count`);
      const openSecondThread = main.getByTestId(`message-${otherRoot.id}-reply-count`);

      await test.step("Stage files in the channel and its first thread", async () => {
        await mainComposer.editor.fill(mainDraft);
        await mainComposer.input.setInputFiles(imageFile);
        await expect(mainComposer.send).toBeEnabled();

        await openFirstThread.click();
        await expect(thread.pending).toHaveCount(0);
        await thread.editor.fill(threadDraft);
        await thread.input.setInputFiles(textFile);
        await expect(thread.send).toBeEnabled();
        await expect(mainComposer.image(imageFile.name)).toBeVisible();
        await expect(thread.files).toHaveText(textFile.name);
      });

      await test.step("Switch threads while editing and stage a third file", async () => {
        await editMessage(page, messageById(panel, reply.id));
        await expect(thread.pending).toHaveCount(0);
        // Switching directly to another thread also abandons the current edit.
        await openSecondThread.click();
        await expect(thread.editing).toHaveCount(0);
        await expect(thread.editor).toHaveText("");
        await expect(thread.pending).toHaveCount(0);
        await thread.input.setInputFiles(otherFile);
        await expect(thread.send).toBeEnabled();
        await openFirstThread.click();
        await expect(thread.editor).toHaveText(threadDraft);
        await expect(thread.files).toHaveText(textFile.name);
      });

      await test.step("Reopen the thread and navigate away from the channel", async () => {
        await panel.getByTestId("thread-close").click();
        await expect(panel).toHaveCount(0);
        await expect(mainComposer.editor).toHaveText(mainDraft);
        await expect(mainComposer.image(imageFile.name)).toBeVisible();
        await openFirstThread.click();
        await expect(thread.files).toHaveText(textFile.name);

        await channelRow(page, "general").click();
        await expect(composer.pending).toHaveCount(0);
        await channelRow(page, fixture.projectChannel.name).click();
        await expect(mainComposer.editor).toHaveText(mainDraft);
        await expect(mainComposer.image(imageFile.name)).toBeVisible();
        await openFirstThread.click();
        await expect(thread.editor).toHaveText(threadDraft);
        await expect(thread.files).toHaveText(textFile.name);
      });

      await test.step("Send each draft and verify the remaining thread is untouched", async () => {
        await thread.send.click();
        await expect(messageByText(panel, threadDraft)).toContainText(textFile.name);
        await expect(messageByText(panel, threadDraft).getByAltText(imageFile.name, { exact: true })).toHaveCount(0);
        await expect(thread.pending).toHaveCount(0);
        await expect(mainComposer.editor).toHaveText(mainDraft);
        await expect(mainComposer.image(imageFile.name)).toBeVisible();

        await mainComposer.send.click();
        await expect(messageByText(main, mainDraft).getByAltText(imageFile.name, { exact: true })).toBeVisible();
        await expect(messageByText(main, mainDraft)).not.toContainText(textFile.name);
        await expect(mainComposer.pending).toHaveCount(0);

        await openSecondThread.click();
        await expect(thread.files).toHaveText(otherFile.name);
        await expect(thread.pending).toHaveCount(1);
      });
    });

    test("preserves the unsent draft while saving a message edit", async ({ page }) => {
      const composer = attachmentComposer(page);
      await page.goto(`/channels/${fixture.generalChannel.id}`);
      const sent = `Edit target ${uniqueSuffix("draft")}`;
      const draft = "Draft waiting under an edit";
      await composer.editor.fill(sent);
      await composer.editor.press("Enter");
      const message = messageByText(page, sent);
      await expect(message).toBeVisible();

      await composer.editor.fill(draft);
      await composer.input.setInputFiles(textFile);
      await expect(composer.pending).toHaveCount(1);
      await expect(composer.send).toBeEnabled();

      await editMessage(page, message);
      await expect(composer.editing).toBeVisible();
      await expect(composer.pending).toHaveCount(0);
      await composer.editor.fill(`${sent} updated`);
      await composer.send.click();

      await expect(message).toContainText("updated");
      await expect(message).not.toContainText(textFile.name);
      await expect(composer.editor).toHaveText(draft);
      await expect(composer.files).toHaveText(textFile.name);
    });

    test("discards message attachments when cancelling a thread edit", async ({ page }) => {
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
      const thread = attachmentComposer(panel);
      await editMessage(page, messageById(panel, reply.id));
      await expect(thread.pending).toHaveCount(1);

      await thread.editing.getByRole("button", { name: "Cancel" }).click();

      await expect(thread.editing).toHaveCount(0);
      await expect(thread.editor).toHaveText("");
      await expect(thread.pending).toHaveCount(0);
      await expect(thread.send).toBeDisabled();
      await expect(panel.getByTestId(`message-${reply.id}`)).toContainText("already-sent.txt");
    });
  });

  test.describe("uploads", () => {
    test("finishes uploading while another channel is open", async ({ page }) => {
      const composer = attachmentComposer(page);
      const upload = await holdNextRequest(page, UPLOADS);
      await page.goto(`/channels/${fixture.generalChannel.id}`);
      const uploadedFile = { ...textFile, name: `${uniqueSuffix("background-upload")}.txt` };
      await composer.input.setInputFiles(uploadedFile);
      await expect(composer.uploading).toBeVisible();
      await upload.requested;

      await channelRow(page, fixture.projectChannel.name).click();
      await expect(page.getByTestId("channel-title")).toContainText(fixture.projectChannel.name);
      await expect(composer.uploading).toHaveCount(0);

      // Returning early still shows the upload and blocks an incomplete send.
      await channelRow(page, "general").click();
      await expect(composer.uploading).toBeVisible();
      await expect(composer.send).toBeDisabled();

      await channelRow(page, fixture.projectChannel.name).click();
      await expect(composer.uploading).toHaveCount(0);
      const uploaded = page.waitForResponse(UPLOADS);
      upload.release();
      await uploaded;

      await channelRow(page, "general").click();
      await expect(composer.files).toHaveText(uploadedFile.name);
      await expect(composer.send).toBeEnabled();
      await composer.send.click();
      await expect(messageByText(page, uploadedFile.name)).toHaveCount(1);
      await expect(composer.pending).toHaveCount(0);
    });

    test("blocks sending until overlapping uploads finish", async ({ page }) => {
      const composer = attachmentComposer(page);
      const firstUpload = await holdNextRequest(page, UPLOADS);
      await page.goto(`/channels/${fixture.generalChannel.id}`);
      await composer.input.setInputFiles(textFile);
      await expect(composer.uploading).toBeVisible();
      await firstUpload.requested;
      const secondCompleted = page.waitForResponse(UPLOADS);
      await composer.input.setInputFiles(imageFile);
      await secondCompleted;
      await expect(page.getByRole("button", { name: "Edit image" })).toBeEnabled();
      await expect(composer.send).toBeDisabled();
      await expect(composer.schedule).toBeDisabled();
      firstUpload.release();
      await expect(composer.send).toBeEnabled();
      await expect(composer.pending).toHaveCount(2);
    });

    test("keeps removed files out of the draft when their uploads finish", async ({ page }) => {
      const composer = attachmentComposer(page);
      const upload = await holdNextRequest(page, UPLOADS);
      await page.goto(`/channels/${fixture.generalChannel.id}`);
      await composer.input.setInputFiles(imageFile);
      await expect(composer.uploading).toBeVisible();
      await upload.requested;
      await composer.remove.click();
      await expect(composer.pending).toHaveCount(0);
      await channelRow(page, fixture.projectChannel.name).click();
      const uploaded = page.waitForResponse(UPLOADS);
      upload.release();
      await uploaded;
      await channelRow(page, "general").click();
      await expect(composer.pending).toHaveCount(0);
      await expect(composer.send).toBeDisabled();
    });

    test("finishes an image edit in the background and preserves the edited preview", async ({ page }) => {
      const composer = attachmentComposer(page);
      await page.goto(`/channels/${fixture.generalChannel.id}`);
      await composer.input.setInputFiles(imageFile);
      await expect(composer.send).toBeEnabled();
      const originalSrc = await composer.preview.getAttribute("src");

      const upload = await holdNextRequest(page, UPLOADS);
      await page.getByRole("button", { name: "Edit image" }).click();
      const dialog = page.getByRole("dialog", { name: "Edit image" });
      await dialog.getByRole("button", { name: "Rectangle" }).click();
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(composer.uploading).toHaveCount(1);
      await upload.requested;
      await dialog.getByRole("button", { name: "Cancel" }).click();

      await channelRow(page, fixture.projectChannel.name).click();
      await expect(composer.pending).toHaveCount(0);
      await channelRow(page, "general").click();
      await expect(composer.preview).toHaveAttribute("src", originalSrc!);
      await expect(composer.send).toBeDisabled();
      upload.release();
      await expect(composer.send).toBeEnabled();
      await expect(composer.preview).toHaveAttribute("alt", "draft-image.jpg");
      const editedSrc = await composer.preview.getAttribute("src");
      expect(editedSrc).toMatch(/^blob:/);
      expect(editedSrc).not.toBe(originalSrc);
      await channelRow(page, fixture.projectChannel.name).click();
      await channelRow(page, "general").click();
      await expect(composer.preview).toHaveAttribute("src", editedSrc!);
      await expect.poll(() => composer.preview.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    });

    test("reports a failed background upload in its original conversation", async ({ page }) => {
      const composer = attachmentComposer(page);
      const upload = await holdNextRequest(page, UPLOADS, {
        respond: (route) => route.fulfill({ status: 500, json: { error: "Draft upload failed" } }),
      });
      await page.goto(`/channels/${fixture.generalChannel.id}`);
      await composer.input.setInputFiles(textFile);
      await expect(composer.uploading).toBeVisible();
      await upload.requested;

      await channelRow(page, fixture.projectChannel.name).click();
      const failed = page.waitForResponse(UPLOADS);
      upload.release();
      await failed;
      await expect(page.getByTestId("channel-error")).toHaveCount(0);

      await channelRow(page, "general").click();
      await expect(page.getByTestId("channel-error")).toContainText(SERVER_ERROR);
      await expect(composer.pending).toHaveCount(1);
      await expect(composer.send).toBeDisabled();
      await composer.pending.getByRole("button", { name: /Try again/ }).click();
      await expect(composer.send).toBeEnabled();
      await expect(composer.files).toHaveText(textFile.name);
      await expect(page.getByTestId("channel-error")).toHaveCount(0);
    });

    test("reports a failed upload when its thread is reopened", async ({ page }) => {
      const root = fixture.messages.threadRoot;
      const upload = await holdNextRequest(page, UPLOADS, {
        respond: (route) => route.fulfill({ status: 503, json: { error: "Thread upload failed" } }),
      });
      await page.goto(`/channels/${fixture.projectChannel.id}`);
      const openThread = page.getByTestId(`message-${root.id}-reply-count`);
      await openThread.click();
      const panel = threadPanel(page);
      const thread = attachmentComposer(panel);
      await thread.input.setInputFiles(textFile);
      await expect(thread.uploading).toBeVisible();
      await upload.requested;
      await panel.getByTestId("thread-close").click();
      const failed = page.waitForResponse(UPLOADS);
      upload.release();
      await failed;
      await expect(page.getByTestId("channel-error")).toHaveCount(0);

      const threadLoad = await holdNextRequest(
        page,
        `**/api/channels/${fixture.projectChannel.id}/messages/${root.id}/thread`,
        { method: "GET" },
      );
      await openThread.click();
      await threadLoad.requested;
      await expect(panel.locator(".error")).toContainText(SERVER_ERROR);
      threadLoad.release();
      await expect(messageById(panel, fixture.messages.threadReply.id)).toBeVisible();
      await expect(panel.locator(".error")).toContainText(SERVER_ERROR);
      await expect(thread.pending.getByRole("button", { name: /Try again/ })).toBeVisible();
      await thread.remove.click();
      await expect(thread.pending).toHaveCount(0);
    });
  });

  test.describe("delivery", () => {
    test("retains attachments after a failed schedule and clears them on success", async ({ page }) => {
      const composer = attachmentComposer(page);
      let attempts = 0;
      await page.route(SCHEDULED, async (route) => {
        if (route.request().method() === "POST" && ++attempts === 1) {
          return route.fulfill({ status: 503, json: { error: "Schedule failed" } });
        }
        await route.continue();
      });
      await page.goto(`/channels/${fixture.projectChannel.id}`);
      const draft = uniqueSuffix("Scheduled draft");
      await composer.editor.fill(draft);
      await composer.input.setInputFiles(textFile);
      await expect(composer.send).toBeEnabled();
      await scheduleTomorrow(page);
      await expect(page.getByTestId("channel-error")).toContainText(SERVER_ERROR);
      await channelRow(page, "general").click();
      await channelRow(page, fixture.projectChannel.name).click();
      await expect(composer.editor).toHaveText(draft);
      await expect(composer.files).toHaveText(textFile.name);

      const scheduled = waitForScheduledMessage(page);
      await scheduleTomorrow(page);
      const { scheduled: created } = await (await scheduled).json();
      expect(created.attachments.map((attachment) => attachment.name)).toEqual([textFile.name]);
      await expect(composer.pending).toHaveCount(0);
      await expect(composer.editor).toHaveText("");
      await requestAsToken(page, fixture.alice.token, `/scheduled/${created.id}`, { method: "DELETE" });
      await channelRow(page, "general").click();
      await channelRow(page, fixture.projectChannel.name).click();
      await expect(composer.pending).toHaveCount(0);
    });

    test("clears only the submitted draft when a background schedule completes", async ({ page }) => {
      const composer = attachmentComposer(page);
      const schedule = await holdNextRequest(page, SCHEDULED);
      await page.goto(`/channels/${fixture.projectChannel.id}`);
      await composer.editor.fill("Scheduled version");
      await composer.input.setInputFiles(textFile);
      await expect(composer.send).toBeEnabled();
      await scheduleTomorrow(page);
      await schedule.requested;

      await channelRow(page, "general").click();
      await channelRow(page, fixture.projectChannel.name).click();
      await composer.editor.fill("Next draft");
      await composer.input.setInputFiles(imageFile);
      await expect(composer.uploading).toHaveCount(0);
      await expect(composer.send).toBeDisabled();
      const scheduled = waitForScheduledMessage(page);
      schedule.release();
      const { scheduled: created } = await (await scheduled).json();
      expect(created.attachments.map((attachment) => attachment.name)).toEqual([textFile.name]);
      await expect(composer.files).toHaveCount(0);
      await expect(composer.image(imageFile.name)).toBeVisible();
      await expect(composer.editor).toHaveText("Next draft");
      await requestAsToken(page, fixture.alice.token, `/scheduled/${created.id}`, { method: "DELETE" });
    });

    test("retains the draft until a send succeeds, including after a rejected send", async ({ page }) => {
      const composer = attachmentComposer(page);
      const retry = await mockSendRetry(page);
      await page.goto(`/channels/${fixture.generalChannel.id}`);
      const draft = uniqueSuffix("Send retry");
      await composer.editor.fill(draft);
      await composer.input.setInputFiles(textFile);
      await expect(composer.send).toBeEnabled();
      await composer.send.click();
      await expect.poll(retry.attempts).toBe(1);
      await channelRow(page, fixture.projectChannel.name).click();
      await expect(page.getByTestId("channel-title")).toContainText(fixture.projectChannel.name);
      await channelRow(page, "general").click();
      await expect(page.getByTestId("channel-title")).toContainText("general");
      await expect(composer.editor).toHaveText(draft);
      await expect(composer.files).toHaveText(textFile.name);
      await expect(composer.send).toBeDisabled();

      retry.rejectFirst();
      await expect(page.getByTestId("channel-error")).toContainText("Message rejected");
      await expect(composer.send).toBeEnabled();
      await expect(composer.editor).toHaveText(draft);
      await expect(composer.files).toHaveText(textFile.name);
      await composer.send.click();
      await expect(messageByText(page, draft)).toHaveCount(1);
      await expect(messageByText(page, draft)).toContainText(textFile.name);
      await channelRow(page, fixture.projectChannel.name).click();
      await expect(page.getByTestId("channel-title")).toContainText(fixture.projectChannel.name);
      await channelRow(page, "general").click();
      await expect(page.getByTestId("channel-title")).toContainText("general");
      await expect(composer.send).toBeDisabled();
      await expect(composer.files).toHaveText(textFile.name);
      retry.acknowledgeRetry();
      await expect(composer.pending).toHaveCount(0);
      await expect(composer.editor).toHaveText("");
      expect(retry.attempts()).toBe(2);
    });
  });

  test.describe("session lifecycle", () => {
    test("clears in-memory attachments on reload while keeping draft text", async ({ page }) => {
      const composer = attachmentComposer(page);
      await page.goto(`/channels/${fixture.generalChannel.id}`);
      const draft = uniqueSuffix("Reload draft");
      await composer.editor.fill(draft);
      await composer.input.setInputFiles(textFile);
      await expect(composer.send).toBeEnabled();
      await expect(composer.uploading).toHaveCount(0);
      await page.reload();
      await expect(composer.editor).toHaveText(draft);
      await expect(composer.pending).toHaveCount(0);
    });

    test("clears all attachment drafts on logout, even with an upload in flight", async ({ page }) => {
      const composer = attachmentComposer(page);
      await page.goto(`/channels/${fixture.generalChannel.id}`);
      await composer.input.setInputFiles(textFile);
      await expect(composer.send).toBeEnabled();
      await channelRow(page, fixture.projectChannel.name).click();

      const upload = deferred();
      const uploadCompleted = deferred();
      let responseReady = false;
      await page.route(UPLOADS, async (route) => {
        const response = await route.fetch();
        responseReady = response.ok();
        await upload.promise;
        try {
          await route.fulfill({ response });
        } catch {
          // A document navigation during sign-in may abort the old request.
        } finally {
          uploadCompleted.resolve();
        }
      });
      await composer.input.setInputFiles(imageFile);
      await expect(composer.uploading).toBeVisible();
      await expect.poll(() => responseReady).toBe(true);
      await page.getByTestId("rail-settings").click();
      await page.getByTestId("settings-logout").click();
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      await openLocalAuth(page);
      await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();

      await page.getByLabel("Username").fill(fixture.alice.username);
      await page.getByTestId("auth-password").fill(fixture.alice.password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page.getByTestId("rail-settings")).toBeVisible();
      await channelRow(page, "general").click();
      await expect(composer.pending).toHaveCount(0);
      await channelRow(page, fixture.projectChannel.name).click();
      await expect(composer.pending).toHaveCount(0);
      upload.resolve();
      await uploadCompleted.promise;
      await expect(composer.pending).toHaveCount(0);
      await expect(composer.send).toBeDisabled();
    });
  });
});
