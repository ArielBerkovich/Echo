import { expect, test } from "@playwright/test";
import { requestAsToken, seedWorkspaceFixture, uniqueSuffix } from "./helpers.js";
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
  const response = await page.request.post(`http://127.0.0.1:8090/api/channels/${fixture.generalChannel.id}/messages/${message.id}/questionnaire-submit`, {
    headers: { Authorization: `Bearer ${fixture.alice.token}` }, data: { answers },
  });
  expect(response.status()).toBe(409);
});

test("rejects malformed questionnaire definitions at message creation", async ({ page }) => {
  const response = await page.request.post(`http://127.0.0.1:8090/api/channels/${fixture.generalChannel.id}/messages`, {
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
  const url = `http://127.0.0.1:8090/api/channels/${fixture.generalChannel.id}/messages/${message.id}/questionnaire-submit`;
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
  const response = await page.request.get(`http://127.0.0.1:8090/api/channels/${fixture.generalChannel.id}/messages/${message.id}/thread`, {
    headers: { Authorization: `Bearer ${fixture.alice.token}` },
  });
  const thread = await response.json();
  expect(thread.replies).toHaveLength(2);
  expect(thread.replies.map(reply => reply.author.displayName)).toEqual(["Echo Actions", "Echo Actions"]);
});
