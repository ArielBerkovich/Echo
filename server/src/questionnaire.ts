import crypto from "node:crypto";
import { validWebhookUrl } from "./routes/mentionWebhooks.js";
import { decryptAllureSecret } from "./allure.js";

function cleanText(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function sanitizeQuestionnaire(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) || !Array.isArray(input.questions)) return null;
  const webhookUrl = cleanText(input.webhookUrl, 2048);
  const webhookSecret = cleanText(input.webhookSecret, 256);
  if (!validWebhookUrl(webhookUrl) || webhookSecret.length < 16 || input.questions.length < 1 || input.questions.length > 10) return null;
  const questionIds = new Set();
  const questions = [];
  for (const raw of input.questions) {
    const id = cleanText(raw?.id, 64);
    const prompt = cleanText(raw?.prompt, 500);
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || !prompt || questionIds.has(id) || !Array.isArray(raw?.options) || raw.options.length < 2 || raw.options.length > 8) return null;
    questionIds.add(id);
    const optionIds = new Set();
    const options = [];
    for (const option of raw.options) {
      const optionId = cleanText(option?.id, 64);
      const label = cleanText(option?.label, 200);
      if (!/^[a-zA-Z0-9_-]+$/.test(optionId) || !label || optionIds.has(optionId)) return null;
      optionIds.add(optionId);
      options.push({ id: optionId, label, description: cleanText(option?.description, 300) });
    }
    questions.push({
      id, prompt, description: cleanText(raw.description, 500),
      allowMultiple: raw.allowMultiple === true,
      allowCustomAnswer: raw.allowCustomAnswer !== false,
      options,
    });
  }
  return { webhookUrl, webhookSecret, questions, submissions: [] };
}

export function questionnaireError(input) {
  if (input === undefined || input === null) return null;
  return sanitizeQuestionnaire(input) ? null : "questionnaire needs a public HTTPS webhook, a 16-character signing secret, and 1–10 valid questions with 2–8 unique options each";
}


export function sanitizeQuestionnaireAnswers(questionnaire, rawAnswers) {
  if (!questionnaire?.questions?.length || !Array.isArray(rawAnswers) || rawAnswers.length !== questionnaire.questions.length) return null;
  if (rawAnswers.some((answer) => !answer || typeof answer !== "object" || Array.isArray(answer) || typeof answer.questionId !== "string" || (answer.optionIds !== undefined && !Array.isArray(answer.optionIds)))) return null;
  const byId = new Map(rawAnswers.map((answer) => [String(answer?.questionId || ""), answer]));
  if (byId.size !== questionnaire.questions.length) return null;
  const answers = [];
  for (const question of questionnaire.questions) {
    const raw = byId.get(question.id);
    if (!raw) return null;
    const requestedIds = Array.isArray(raw.optionIds) ? raw.optionIds.map((value) => String(value)) : [];
    if (new Set(requestedIds).size !== requestedIds.length) return null;
    const validIds = requestedIds.filter((id) => question.options.some((option) => option.id === id));
    if (validIds.length !== requestedIds.length || (!question.allowMultiple && validIds.length > 1)) return null;
    const customAnswer = cleanText(raw.customAnswer, 1000);
    if (!question.allowCustomAnswer && customAnswer) return null;
    if (!validIds.length && !customAnswer) return null;
    answers.push({ questionId: question.id, optionIds: validIds, customAnswer });
  }
  return answers;
}

export function dispatchQuestionnaireWebhook(message, channel, submission) {
  const questionnaire = message.questionnaire;
  if (!questionnaire?.webhookUrl) return;
  const event = {
    id: crypto.randomUUID(),
    type: "message_questionnaire.submitted",
    occurredAt: submission.submittedAt.toISOString(),
    workspaceId: "workspace",
    channelId: String(channel._id),
    messageId: String(message._id),
    user: { id: String(submission.userId), username: submission.username, displayName: submission.displayName },
    answers: submission.answers.map((answer) => {
      const question = questionnaire.questions.find((item) => item.id === answer.questionId);
      return {
        questionId: answer.questionId,
        question: question?.prompt || "",
        selectedOptions: (answer.optionIds || []).map((id) => question?.options.find((option) => option.id === id)?.label).filter(Boolean),
        customAnswer: answer.customAnswer || "",
      };
    }),
  };
  const payload = JSON.stringify(event);
  const timestamp = String(Date.now());
  const secret = decryptAllureSecret(questionnaire.webhookSecretCiphertext);
  if (!secret) {
    console.error(`Questionnaire webhook secret for message ${message._id} could not be decrypted`);
    return;
  }
  const signature = crypto.createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  queueMicrotask(async () => {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const response = await fetch(questionnaire.webhookUrl, {
          method: "POST", redirect: "error",
          headers: { "content-type": "application/json", "x-echo-event": event.type, "x-echo-delivery": event.id, "x-echo-timestamp": timestamp, "x-echo-signature": `sha256=${signature}` },
          body: payload, signal: AbortSignal.timeout(8000),
        });
        if (response.ok) return;
        console.warn(`Questionnaire webhook ${event.id} failed with ${response.status} (attempt ${attempt})`);
      } catch (error) {
        console.warn(`Questionnaire webhook ${event.id} failed (attempt ${attempt}):`, error?.message || error);
      }
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 250));
    }
  });
}
