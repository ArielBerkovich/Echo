import crypto from "node:crypto";
import { ensureActionBot } from "../actionRequests.js";
import { sendMessage } from "./messageService.js";
import { Message } from "../models/Message.js";

export async function postQuestionnaireReply(channel, message, submission) {
  const bot = await ensureActionBot();
  const lines = submission.answers.map((answer) => {
    const question = message.questionnaire.questions.find((item) => item.id === answer.questionId);
    const selected = answer.optionIds.map((optionId) => question?.options.find((option) => option.id === optionId)?.label).filter(Boolean);
    if (answer.customAnswer) selected.push(answer.customAnswer);
    return `• *${question?.prompt || "Answer"}*\n  ${selected.join(", ")}`;
  });
  const body = `*Questionnaire response from ${submission.displayName || submission.username}*\n\n${lines.join("\n\n")}`;
  const suffix = "\n\n… Full answers are saved on the questionnaire.";
  const boundedBody = body.length > 4000 ? body.slice(0, 4000 - suffix.length) + suffix : body;
  const idempotencyKey = `questionnaire-${message._id}-${submission.userId}`;
  try {
    await sendMessage({
      channel,
      authorId: bot._id,
      body: boundedBody,
      expandWorkItems: false,
      parentId: message.parentId || message._id,
      idempotencyKey,
    });
  } catch (error) {
    // A simultaneous retry can win the unique message key after our lookup.
    if (error?.code !== 11000 || !await Message.exists({
      channel: channel._id, author: bot._id, idempotencyKey,
    })) throw error;
  }
}

export async function sendInteractiveMessage({ authorId, actions, questionnaire, idempotencyKey, ...message }) {
  if (!actions && !questionnaire) {
    return sendMessage({ ...message, authorId, idempotencyKey });
  }
  const bot = await ensureActionBot();
  // Interactive messages share a bot author; keep each caller's keys separate.
  const key = idempotencyKey
    ? `interactive-${crypto.createHash("sha256").update(JSON.stringify([String(authorId), idempotencyKey])).digest("hex")}`
    : null;
  return sendMessage({ ...message, authorId: bot._id, actions, questionnaire, idempotencyKey: key });
}
