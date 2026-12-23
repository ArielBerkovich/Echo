import { z } from "zod";
import { User } from "./models/User.js";
import { dispatchInteractiveWebhook, interactiveId, optionalText, requiredText, uniqueIds, webhookFields } from "./lib/interactiveContent.js";

const BOT_USERNAME = "echo-actions-bot";

export async function ensureActionBot() {
  return User.findOneAndUpdate(
    { username: BOT_USERNAME },
    { $set: { displayName: "Echo Actions", avatarUrlOverride: "/echo-actions-bot.svg" }, $setOnInsert: { passwordHash: "x" } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
}

const actionItemSchema = z.object({
  id: interactiveId,
  label: requiredText(100),
  buttonLabel: optionalText(32),
  declineButtonLabel: optionalText(32),
  details: optionalText(500),
});

export const messageActionsSchema = z.object({
  ...webhookFields,
  items: z.array(actionItemSchema).min(1).max(5).refine(uniqueIds),
});

export function sanitizeMessageActions(input: unknown) {
  const parsed = messageActionsSchema.safeParse(input);
  if (!parsed.success) return null;
  const items = parsed.data.items.map(item => ({
    ...item,
    buttonLabel: item.buttonLabel || "Approve",
    declineButtonLabel: item.declineButtonLabel || "Decline",
    response: null,
  }));
  return { ...parsed.data, items };
}

export function dispatchActionWebhook(message, channel, action, response) {
  return dispatchInteractiveWebhook(message.actions, message, channel, "message_action.responded", response, response.respondedAt, {
    actionId: action.id,
    actionLabel: action.label,
    actionDetails: action.details || "",
    response: { value: response.value, label: response.label },
  });
}
