import { z } from "zod";
import { dispatchInteractiveWebhook, interactiveId, optionalText, requiredText, uniqueIds, webhookFields } from "./lib/interactiveContent.js";

const optionSchema = z.object({
  id: interactiveId,
  label: requiredText(200),
  description: optionalText(300),
});

const questionSchema = z.object({
  id: interactiveId,
  prompt: requiredText(500),
  description: optionalText(500),
  allowMultiple: z.boolean().default(false),
  allowCustomAnswer: z.boolean().default(true),
  options: z.array(optionSchema).min(2).max(8).refine(uniqueIds),
});

export const questionnaireSchema = z.object({
  ...webhookFields,
  questions: z.array(questionSchema).min(1).max(10).refine(uniqueIds),
});

export function sanitizeQuestionnaire(input: unknown) {
  const parsed = questionnaireSchema.safeParse(input);
  return parsed.success ? { ...parsed.data, submissions: [] } : null;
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
  if (!message.questionnaire?.webhookUrl) return;
  return dispatchInteractiveWebhook(
    message.questionnaire, message, channel, "message_questionnaire.submitted",
    submission, submission.submittedAt,
    { answers: describeQuestionnaireAnswers(message.questionnaire, submission.answers) },
  );
}
