import crypto from "node:crypto";
import { ensureActionBot, dispatchActionWebhook, sanitizeMessageActions } from "../actionRequests.js";
import { sendMessage } from "./messageService.js";
import { Message } from "../models/Message.js";
import { Channel, canParticipateInChannel } from "../models/Channel.js";
import { User } from "../models/User.js";
import { isValidObjectId } from "../lib/objectId.js";
import { emitToChannel } from "../realtime.js";
import { describeQuestionnaireAnswers, dispatchQuestionnaireWebhook, QUESTIONNAIRE_VALIDATION_ERROR, sanitizeQuestionnaire, sanitizeQuestionnaireAnswers } from "../questionnaire.js";

async function postQuestionnaireReply(channel, message, submission) {
  const bot = await ensureActionBot();
  const lines = describeQuestionnaireAnswers(message.questionnaire, submission.answers).map(answer => {
    const selected = [...answer.selectedOptions];
    if (answer.customAnswer) selected.push(answer.customAnswer);
    return `• *${answer.question || "Answer"}*\n  ${selected.join(", ")}`;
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

export function parseInteractiveContent(rawActions, rawQuestionnaire) {
  const actions = rawActions === undefined ? null : sanitizeMessageActions(rawActions);
  if (rawActions !== undefined && !actions) {
    return { error: "invalid message actions or webhook URL" };
  }
  const questionnaire = rawQuestionnaire == null ? null : sanitizeQuestionnaire(rawQuestionnaire);
  if (rawQuestionnaire != null && !questionnaire) {
    return { error: QUESTIONNAIRE_VALIDATION_ERROR };
  }
  if (actions && questionnaire) {
    return { error: "send either actions or a questionnaire in a message, not both" };
  }
  return { actions, questionnaire };
}

async function findParticipant(id, messageId, userId) {
  if (!isValidObjectId(id) || !isValidObjectId(messageId)) return null;
  const [channel, user] = await Promise.all([Channel.findById(id), User.findById(userId)]);
  if (!channel || !user || !canParticipateInChannel(channel, userId)) return null;
  return { channel, user };
}

function publishInteractiveUpdate(channel, message, field) {
  const { id, channelId, parentId, [field]: value } = message.toPublicJSON();
  emitToChannel(String(channel._id), "message:update", { id, channelId, parentId, [field]: value });
  return value;
}

export async function submitQuestionnaire({ channelId: id, messageId, userId, answers: rawAnswers }) {
  const participant = await findParticipant(id, messageId, userId);
  if (!participant) return { status: 404, data: { error: "questionnaire not found" } };
  const { channel, user } = participant;
  const message = await Message.findOne({ _id: messageId, channel: id, questionnaire: { $ne: null } });
  if (!message?.questionnaire) return { status: 404, data: { error: "questionnaire not found" } };
  const priorSubmission = (message.questionnaire.submissions || []).find((submission) => submission.userId.equals(user._id));
  if (priorSubmission) {
    await postQuestionnaireReply(channel, message, priorSubmission);
    return { status: 409, data: { error: "you have already submitted answers", questionnaire: message.toPublicJSON().questionnaire } };
  }
  const answers = sanitizeQuestionnaireAnswers(message.questionnaire, rawAnswers);
  if (!answers) return { status: 400, data: { error: "answer every question with a valid option or custom answer" } };
  const submission = {
    userId: user._id,
    displayName: user.displayName,
    username: user.username,
    submittedAt: new Date(),
    answers,
  };
  const updated = await Message.findOneAndUpdate(
    { _id: message._id, channel: channel._id, "questionnaire.submissions.userId": { $ne: user._id } },
    { $push: { "questionnaire.submissions": submission } },
    { new: true },
  );
  if (!updated) return { status: 409, data: { error: "you have already submitted answers" } };
  const questionnaire = publishInteractiveUpdate(channel, updated, "questionnaire");
  dispatchQuestionnaireWebhook(updated, channel, submission);
  await postQuestionnaireReply(channel, updated, submission);
  return { status: 200, data: { questionnaire } };
}

export async function respondToAction({ channelId: id, messageId, userId, actionId, decision }) {
  const participant = await findParticipant(id, messageId, userId);
  if (!participant) return { status: 404, data: { error: "action not found" } };
  const { channel, user } = participant;
  const message = await Message.findOne({ _id: messageId, channel: id, "actions.items.id": actionId });
  if (!message?.actions) return { status: 404, data: { error: "action not found" } };
  const action = message.actions.items.find((item) => item.id === actionId);
  if (action?.response) return { status: 409, data: { error: "this action has already been answered", action: message.toPublicJSON().actions } };
  // Only accept choices offered on this item. Legacy webhooks use past-tense labels.
  const label = action.buttons?.length
    ? action.buttons.find(button => button.id === decision)?.label
    : decision === "approved" ? "Approved" : decision === "declined" ? "Declined" : null;
  if (!label) return { status: 400, data: { error: "decision must match an available action button" } };
  const response = {
    value: decision,
    label,
    userId: user._id,
    displayName: user.displayName,
    username: user.username,
    respondedAt: new Date(),
  };
  const updated = await Message.findOneAndUpdate(
    { _id: message._id, channel: channel._id, "actions.items": { $elemMatch: { id: actionId, response: null } } },
    { $set: { "actions.items.$.response": response } },
    { new: true },
  );
  if (!updated) return { status: 409, data: { error: "this action has already been answered" } };
  const changedAction = updated.actions.items.find((item) => item.id === actionId);
  const actions = publishInteractiveUpdate(channel, updated, "actions");
  dispatchActionWebhook(updated, channel, changedAction, changedAction.response);
  return { status: 200, data: { actions } };
}
