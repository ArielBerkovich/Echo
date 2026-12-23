import { z } from "zod";
import crypto from "node:crypto";
import { deliverWebhook } from "./lib/webhookDelivery.js";
import { validWebhookUrl } from "./routes/mentionWebhooks.js";
import { decryptAllureSecret } from "./allure.js";

const optionSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(200),
  description: z.string().max(300).optional(),
});

const questionSchema = z.object({
  id: z.string().min(1).max(64),
  prompt: z.string().min(1).max(500),
  description: z.string().max(500).optional(),
  allowMultiple: z.boolean().optional(),
  allowCustomAnswer: z.boolean().optional(),
  options: z.array(optionSchema).min(2).max(8),
});

export const questionnaireSchema = z.object({
  webhookUrl: z.string().max(2048).url(),
  webhookSecret: z.string().min(16).max(256),
  questions: z.array(questionSchema).min(1).max(10),
});

export function sanitizeQuestionnaire(input: unknown) {
  const parsed = questionnaireSchema.safeParse(input);
  if (!parsed.success) return null;

  const webhookUrl = parsed.data.webhookUrl.trim();
  const webhookSecret = parsed.data.webhookSecret.trim();
  if (!validWebhookUrl(webhookUrl) || webhookSecret.length < 16) return null;

  const questionIds = new Set<string>();
  const questions = [];
  for (const raw of parsed.data.questions) {
    const id = raw.id.trim();
    const prompt = raw.prompt.trim();
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || !prompt || questionIds.has(id)) return null;
    questionIds.add(id);

    const optionIds = new Set<string>();
    const options = [];
    for (const option of raw.options) {
      const optionId = option.id.trim();
      const label = option.label.trim();
      if (!/^[a-zA-Z0-9_-]+$/.test(optionId) || !label || optionIds.has(optionId)) return null;
      optionIds.add(optionId);
      options.push({ id: optionId, label, description: option.description?.trim() || "" });
    }
    questions.push({
      id,
      prompt,
      description: raw.description?.trim() || "",
      allowMultiple: raw.allowMultiple ?? false,
      allowCustomAnswer: raw.allowCustomAnswer ?? true,
      options,
    });
  }
  return { webhookUrl, webhookSecret, questions, submissions: [] };
}

export const QUESTIONNAIRE_VALIDATION_ERROR = "questionnaire needs a public HTTPS webhook, a 16-character signing secret, and 1–10 valid questions with 2–8 unique options each";

const answerSchema = z.object({
  questionId: z.string(),
  optionIds: z.array(z.string()).optional(),
  customAnswer: z.string().max(1000).optional(),
});

export function sanitizeQuestionnaireAnswers(questionnaire, rawAnswers: unknown) {
  const parsed = z.array(answerSchema).max(10).safeParse(rawAnswers);
  if (!parsed.success || !questionnaire?.questions?.length) return null;
  if (parsed.data.length !== questionnaire.questions.length) return null;

  const byId = new Map(parsed.data.map(answer => [answer.questionId, answer]));
  if (byId.size !== questionnaire.questions.length) return null;

  const answers = [];
  for (const question of questionnaire.questions) {
    const raw = byId.get(question.id);
    if (!raw) return null;

    const optionIds = raw.optionIds ?? [];
    const customAnswer = raw.customAnswer?.trim() ?? "";
    const allowedIds = new Set(question.options.map(option => option.id));
    if (new Set(optionIds).size !== optionIds.length) return null;
    if (optionIds.some(id => !allowedIds.has(id))) return null;
    if (!question.allowMultiple && optionIds.length + Number(!!customAnswer) > 1) return null;
    if (customAnswer && !question.allowCustomAnswer) return null;
    if (!optionIds.length && !customAnswer) return null;

    answers.push({ questionId: question.id, optionIds, customAnswer });
  }
  return answers;
}

export function describeQuestionnaireAnswers(questionnaire, answers) {
  return answers.map(answer => {
    const question = questionnaire.questions.find(item => item.id === answer.questionId);
    const selectedOptionIds = Array.from(answer.optionIds || []);
    return {
      questionId: answer.questionId,
      question: question?.prompt || "",
      selectedOptionIds,
      selectedOptions: selectedOptionIds
        .map(id => question?.options.find(option => option.id === id)?.label)
        .filter(Boolean),
      customAnswer: answer.customAnswer || "",
    };
  });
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
    answers: describeQuestionnaireAnswers(questionnaire, submission.answers),
  };
  const secret = decryptAllureSecret(questionnaire.webhookSecretCiphertext);
  if (!secret) {
    console.error(`Questionnaire webhook secret for message ${message._id} could not be decrypted`);
    return;
  }
  return deliverWebhook(questionnaire.webhookUrl, secret, event, { redirect: "error" });
}
