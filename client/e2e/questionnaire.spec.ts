import { expect, test } from "@playwright/test";
import { apiRequestUrl, requestAsToken, seedToken, seedWorkspaceFixture, uniqueSuffix } from "./helpers.js";
let fixture: Awaited<ReturnType<typeof seedWorkspaceFixture>>;
const questions = [
  { id: "activity", prompt: "Which activities should we plan?", allowMultiple: true, allowCustomAnswer: true, options: [{ id: "lunch", label: "Team lunch" }, { id: "games", label: "Board games" }] },
  { id: "time", prompt: "When should we meet?", allowMultiple: false, allowCustomAnswer: true, options: [{ id: "morning", label: "Morning" }, { id: "afternoon", label: "Afternoon" }] },
  { id: "note", prompt: "Any other notes?", allowMultiple: false, allowCustomAnswer: true, options: [{ id: "diet", label: "Dietary needs" }, { id: "access", label: "Accessibility needs" }] },
];
async function createQuestionnaire(page) {
  const result = await requestAsToken(page, fixture.alice.token, `/channels/${fixture.generalChannel.id}/messages`, {
    method: "POST", body: { body: `Questionnaire ${uniqueSuffix()}`, questionnaire: {
      webhookUrl: "https://example.com/echo-questionnaire-e2e",
      webhookSecret: `e2e-secret-${uniqueSuffix()}-long`, questions,
    } },
  });
  return result.message;
}
async function openWizard(page, id) {
  const message = page.getByTestId(`message-${id}`);
  await message.getByRole("button", { name: "Answer questions" }).click();
  return { message, wizard: page.locator(".questionnaire-inline") };
}
test.beforeEach(async ({ page }) => {
  fixture = await seedWorkspaceFixture(page);
  await page.goto(`/channels/${encodeURIComponent(fixture.generalChannel.name)}`);
  await expect(page.getByTestId("channel-title")).toContainText(fixture.generalChannel.name);
});
test("creates a bot-authored questionnaire and renders its tabs and options", async ({ page }) => {
  const message = await createQuestionnaire(page);
  expect(message.author.displayName).toBe("Echo Actions");
  const { wizard } = await openWizard(page, message.id);
  await expect(wizard.getByRole("tab")).toHaveCount(4);
  await expect(wizard.getByRole("heading", { name: questions[0].prompt })).toBeVisible();
  await expect(wizard.getByRole("checkbox", { name: /Team lunch/ })).toBeVisible();
});
test("jumps between tabs and preserves choice and custom answer drafts", async ({ page }) => {
  const message = await createQuestionnaire(page);
  const { wizard } = await openWizard(page, message.id);
  await wizard.getByRole("checkbox", { name: /Team lunch/ }).check();
  await wizard.getByRole("tab", { name: /Question 3/ }).click();
  await wizard.getByRole("radio", { name: /Dietary needs/ }).check();
  await wizard.getByRole("tab", { name: /Question 1/ }).click();
  await expect(wizard.getByRole("checkbox", { name: /Team lunch/ })).toBeChecked();
  await wizard.getByRole("button", { name: "Add your own answer" }).click();
  await wizard.getByRole("textbox", { name: "Your own answer" }).fill("Planning volunteer");
  await wizard.getByRole("tab", { name: /Review/ }).click();
  await expect(wizard).toContainText("Planning volunteer");
  await expect(wizard).toContainText("Dietary needs");
});
test("submits, exposes a saved answer receipt, and creates an Echo Actions thread reply", async ({ page }) => {
  const message = await createQuestionnaire(page);
  const { message: card, wizard } = await openWizard(page, message.id);
  await wizard.getByRole("checkbox", { name: /Team lunch/ }).check();
  await wizard.getByRole("checkbox", { name: /Board games/ }).check();
  await wizard.getByRole("tab", { name: /Question 2/ }).click();
  await wizard.getByRole("radio", { name: /Afternoon/ }).check();
  await wizard.getByRole("tab", { name: /Question 3/ }).click();
  await wizard.getByRole("button", { name: "Add your own answer" }).click();
  await wizard.getByRole("textbox", { name: "Your own answer" }).fill("Allergy-friendly snacks");
  await wizard.getByRole("tab", { name: /Review/ }).click();
  await wizard.getByRole("button", { name: "Submit answers" }).click();
  await expect(card.getByRole("button", { name: "View your answers" })).toBeVisible();
  await card.getByRole("button", { name: "View your answers" }).click();
  await expect(card).toContainText("Team lunch, Board games");
  await expect(card).toContainText("Allergy-friendly snacks");
  await expect(card.getByRole("button", { name: /Open thread with 1 replies from Echo Actions/ })).toBeVisible();
  await card.getByRole("button", { name: /Open thread/ }).click();
  await expect(page.getByText(/Questionnaire response from Alice Test/)).toBeVisible();
});
test("routes review submission to the first unanswered question", async ({ page }) => {
  const message = await createQuestionnaire(page);
  const { wizard } = await openWizard(page, message.id);
  await wizard.getByRole("tab", { name: /Review/ }).click();
  await wizard.getByRole("button", { name: "Submit answers" }).click();
  await expect(wizard.getByRole("heading", { name: questions[0].prompt })).toBeVisible();
  await expect(wizard.getByRole("alert")).toContainText("Answer this question");
});
test("rejects a repeated submission", async ({ page }) => {
  const message = await createQuestionnaire(page);
  const answers = questions.map(question => ({ questionId: question.id, optionIds: [question.options[0].id], customAnswer: "" }));
  await requestAsToken(page, fixture.alice.token, `/channels/${fixture.generalChannel.id}/messages/${message.id}/questionnaire-submit`, { method: "POST", body: { answers } });
  const response = await page.request.post(apiRequestUrl(`/api/channels/${fixture.generalChannel.id}/messages/${message.id}/questionnaire-submit`), {
    headers: { Authorization: `Bearer ${fixture.alice.token}` }, data: { answers },
  });
  expect(response.status()).toBe(409);
});

test("rejects malformed questionnaire definitions at message creation", async ({ page }) => {
  const response = await page.request.post(apiRequestUrl(`/api/channels/${fixture.generalChannel.id}/messages`), {
    headers: { Authorization: `Bearer ${fixture.alice.token}` },
    data: { body: "invalid questionnaire", questionnaire: {
      webhookUrl: "http://insecure.example/hook",
      webhookSecret: "too-short",
      questions: [{ id: "same", prompt: "Pick", options: [{ id: "x", label: "One" }, { id: "x", label: "Two" }] }],
    } },
  });
  expect(response.status()).toBe(400);
});

test("rejects missing, unknown, and over-selected answers without saving", async ({ page }) => {
  const message = await createQuestionnaire(page);
  const url = apiRequestUrl(`/api/channels/${fixture.generalChannel.id}/messages/${message.id}/questionnaire-submit`);
  const send = answers => page.request.post(url, {
    headers: { Authorization: `Bearer ${fixture.alice.token}` },
    data: { answers },
  });
  expect((await send([])).status()).toBe(400);
  expect((await send(questions.map(question => ({ questionId: question.id, optionIds: ["unknown"], customAnswer: "" })))).status()).toBe(400);
  expect((await send(questions.map(question => ({ questionId: question.id, optionIds: ["lunch", "games"], customAnswer: "" })))).status()).toBe(400);
});

test("review tabs can return to a question and edit the draft", async ({ page }) => {
  const message = await createQuestionnaire(page);
  const { wizard } = await openWizard(page, message.id);
  await wizard.getByRole("tab", { name: /Question 2/ }).click();
  await wizard.getByRole("radio", { name: /Morning/ }).check();
  await wizard.getByRole("tab", { name: /Review/ }).click();
  await wizard.getByRole("button", { name: /Edit answer to When should we meet/ }).click();
  await expect(wizard.getByRole("heading", { name: questions[1].prompt })).toBeVisible();
  await expect(wizard.getByRole("radio", { name: /Morning/ })).toBeChecked();
  await wizard.getByRole("radio", { name: /Afternoon/ }).check();
  await wizard.getByRole("tab", { name: /Review/ }).click();
  await expect(wizard).toContainText("Afternoon");
});

test("lets another participant submit independently and creates a reply for each person", async ({ page }) => {
  const message = await createQuestionnaire(page);
  const answers = questions.map(question => ({ questionId: question.id, optionIds: [question.options[0].id], customAnswer: "" }));
  await requestAsToken(page, fixture.alice.token, `/channels/${fixture.generalChannel.id}/messages/${message.id}/questionnaire-submit`, { method: "POST", body: { answers } });
  await requestAsToken(page, fixture.bob.token, `/channels/${fixture.generalChannel.id}/messages/${message.id}/questionnaire-submit`, { method: "POST", body: { answers } });
  const response = await page.request.get(apiRequestUrl(`/api/channels/${fixture.generalChannel.id}/messages/${message.id}/thread`), {
    headers: { Authorization: `Bearer ${fixture.alice.token}` },
  });
  const thread = await response.json();
  expect(thread.replies).toHaveLength(2);
  expect(thread.replies.map(reply => reply.author.displayName)).toEqual(["Echo Actions", "Echo Actions"]);
});

test("saves maximum-length answers and posts a bounded reply", async ({ page }) => {
  const channelId = fixture.generalChannel.id;
  const definition = Array.from({ length: 10 }, (_, index) => ({
    id: `q${index}`, prompt: "Q".repeat(500),
    options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
  }));
  const { message } = await requestAsToken(page, fixture.alice.token, `/channels/${channelId}/messages`, {
    method: "POST", body: { body: "Long questionnaire", questionnaire: {
      webhookUrl: "https://example.com/hook", webhookSecret: "long-test-secret-123", questions: definition,
    } },
  });
  const answers = definition.map(question => ({ questionId: question.id, customAnswer: "X".repeat(1000) }));
  const result = await requestAsToken(page, fixture.alice.token, `/channels/${channelId}/messages/${message.id}/questionnaire-submit`, {
    method: "POST", body: { answers },
  });
  expect(result.questionnaire.submissions[0].answers.map(answer => answer.customAnswer)).toEqual(answers.map(answer => answer.customAnswer));
  const thread = await requestAsToken(page, fixture.alice.token, `/channels/${channelId}/messages/${message.id}/thread`);
  expect(thread.replies).toHaveLength(1);
  expect(thread.replies[0].body.length).toBeLessThanOrEqual(4000);
  expect(thread.replies[0].body).toContain("Full answers are saved");
});

test("concurrent submissions save only one response and one reply", async ({ page }) => {
  const message = await createQuestionnaire(page);
  const url = apiRequestUrl(`/api/channels/${fixture.generalChannel.id}/messages/${message.id}/questionnaire-submit`);
  const answers = questions.map(question => ({ questionId: question.id, optionIds: [question.options[0].id] }));
  const send = () => page.request.post(url, { headers: { Authorization: `Bearer ${fixture.alice.token}` }, data: { answers } });
  const responses = await Promise.all([send(), send()]);
  expect(responses.map(response => response.status()).sort()).toEqual([200, 409]);
  const thread = await requestAsToken(page, fixture.alice.token, `/channels/${fixture.generalChannel.id}/messages/${message.id}/thread`);
  expect(thread.parent.questionnaire.submissions).toHaveLength(1);
  expect(thread.replies).toHaveLength(1);
  await page.reload();
  await expect(page.getByTestId(`message-${message.id}`).getByRole("button", { name: "View your answers" })).toBeVisible();
});

test("approval and decline buttons are permanent and bot-authored", async ({ page }) => {
  const channelId = fixture.generalChannel.id;
  const { message } = await requestAsToken(page, fixture.alice.token, `/channels/${channelId}/messages`, {
    method: "POST", body: { body: "Permission request", actions: {
      webhookUrl: "https://example.com/hook", webhookSecret: "long-test-secret-123",
      items: [{ id: "azure", label: "Azure access" }, { id: "jenkins", label: "Jenkins access" }],
    } },
  });
  expect(message.author.displayName).toBe("Echo Actions");
  const card = page.getByTestId(`message-${message.id}`);
  await card.getByRole("button", { name: "Approve: Azure access" }).click();
  await expect(card.getByRole("button", { name: /Approve: Azure access/ })).toHaveAttribute("aria-pressed", "true");
  await expect(card.getByRole("button", { name: "Decline: Azure access" })).toBeDisabled();
  await card.getByRole("button", { name: "Decline: Jenkins access" }).click();
  await expect(card.getByRole("button", { name: /Decline: Jenkins access/ })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(card.getByRole("button", { name: /Decline: Jenkins access/ })).toBeDisabled();
});

test("rejects submissions by a non-member of a private channel", async ({ page }) => {
  const { channel } = await requestAsToken(page, fixture.alice.token, "/channels", {
    method: "POST", body: { name: `private-${uniqueSuffix()}`, type: "private" },
  });
  const { message } = await requestAsToken(page, fixture.alice.token, `/channels/${channel.id}/messages`, {
    method: "POST", body: { body: "Private questionnaire", questionnaire: {
      webhookUrl: "https://example.com/hook", webhookSecret: "long-test-secret-123", questions,
    } },
  });
  const answers = questions.map(question => ({ questionId: question.id, optionIds: [question.options[0].id] }));
  const response = await page.request.post(apiRequestUrl(`/api/channels/${channel.id}/messages/${message.id}/questionnaire-submit`), {
    headers: { Authorization: `Bearer ${fixture.bob.token}` }, data: { answers },
  });
  expect(response.status()).toBe(404);
  const thread = await requestAsToken(page, fixture.alice.token, `/channels/${channel.id}/messages/${message.id}/thread`);
  expect(thread.parent.questionnaire.submissions).toHaveLength(0);
  expect(thread.replies).toHaveLength(0);
});

test("supports keyboard navigation between question tabs", async ({ page }) => {
  const message = await createQuestionnaire(page);
  const { wizard } = await openWizard(page, message.id);
  const first = wizard.getByRole("tab", { name: /Question 1/ });
  await first.focus();
  await first.press("ArrowRight");
  await expect(wizard.getByRole("tab", { name: /Question 2/ })).toBeFocused();
  await expect(wizard.getByRole("heading", { name: questions[1].prompt })).toBeVisible();
  await page.keyboard.press("End");
  await expect(wizard.getByRole("tab", { name: /Review/ })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(first).toBeFocused();
});

test("MCP creates and polls a questionnaire with saved answers", async ({ page }) => {
  async function call(name, args) {
    const response = await page.request.post(apiRequestUrl("/mcp"), {
      headers: { Authorization: `Bearer ${fixture.alice.token}`, Accept: "application/json, text/event-stream" },
      data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    });
    expect(response.ok()).toBeTruthy();
    const body = await response.text();
    const data = body.split("\n").find(line => line.startsWith("data: "));
    const rpc = JSON.parse(data ? data.slice(6) : body);
    expect(rpc.result?.isError).not.toBeTruthy();
    return JSON.parse(rpc.result.content[0].text);
  }
  const { message } = await call("echo_send_message", {
    channel: fixture.generalChannel.name, body: "MCP questionnaire",
    questionnaire: { webhookUrl: "https://example.com/hook", webhookSecret: "long-test-secret-123", questions },
  });
  expect(message.author.displayName).toBe("Echo Actions");
  const answers = questions.map(question => ({ questionId: question.id, optionIds: [question.options[0].id] }));
  await requestAsToken(page, fixture.alice.token, `/channels/${fixture.generalChannel.id}/messages/${message.id}/questionnaire-submit`, { method: "POST", body: { answers } });
  const history = await call("echo_get_channel_messages", { channel: fixture.generalChannel.name });
  const saved = history.messages.find(item => item.id === message.id);
  expect(saved.questionnaire.submissions[0].answers).toHaveLength(questions.length);
  expect(saved.questionnaire.webhookSecret).toBeUndefined();
  expect(saved.questionnaire.webhookUrl).toBeUndefined();
});

test("updates another participant's open channel and thread in real time", async ({ page, browser }) => {
  const message = await createQuestionnaire(page);
  const answers = questions.map(question => ({ questionId: question.id, optionIds: [question.options[0].id] }));
  const path = `/channels/${fixture.generalChannel.id}/messages/${message.id}/questionnaire-submit`;
  await requestAsToken(page, fixture.alice.token, path, { method: "POST", body: { answers } });
  const card = page.getByTestId(`message-${message.id}`);
  await card.getByRole("button", { name: /Open thread/ }).click();
  const context = await browser.newContext();
  try {
    const bob = await context.newPage();
    await seedToken(bob, fixture.bob.token);
    await bob.goto(new URL(`/channels/${encodeURIComponent(fixture.generalChannel.name)}`, page.url()).toString());
    await expect(bob.getByTestId(`message-${message.id}`)).toContainText("1 submitted");
    await requestAsToken(bob, fixture.bob.token, path, { method: "POST", body: { answers } });
    await expect(card.first()).toContainText("2 submitted");
    await expect(page.getByTestId("thread-body").getByTestId(`message-${message.id}`)).toContainText("2 submitted");
    await expect(page.getByText(/Questionnaire response from Bob Builder/)).toBeVisible();
  } finally {
    await context.close();
  }
});
