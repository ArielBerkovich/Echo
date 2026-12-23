import { z } from "zod";
import crypto from "node:crypto";
import { deliverWebhook } from "./lib/webhookDelivery.js";
import { User } from "./models/User.js";
import { validWebhookUrl } from "./routes/mentionWebhooks.js";
import { decryptAllureSecret } from "./allure.js";

const BOT_USERNAME = "echo-actions-bot";

export async function ensureActionBot() {
  return User.findOneAndUpdate(
    { username: BOT_USERNAME },
    { $set: { displayName: "Echo Actions", avatarUrlOverride: "/echo-actions-bot.svg" }, $setOnInsert: { passwordHash: "x" } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
}

const actionItemSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(100),
  buttonLabel: z.string().max(32).optional(),
  declineButtonLabel: z.string().max(32).optional(),
  details: z.string().max(500).optional(),
});

export const messageActionsSchema = z.object({
  webhookUrl: z.string().max(2048),
  webhookSecret: z.string().min(16).max(256),
  items: z.array(actionItemSchema).min(1).max(5),
});

export function sanitizeMessageActions(input: unknown) {
  const parsed = messageActionsSchema.safeParse(input);
  if (!parsed.success) return null;

  const webhookUrl = parsed.data.webhookUrl.trim();
  const webhookSecret = parsed.data.webhookSecret.trim();
  if (!validWebhookUrl(webhookUrl) || webhookSecret.length < 16) return null;

  const seen = new Set<string>();
  const items = [];
  for (const item of parsed.data.items) {
    const id = item.id.trim();
    const label = item.label.trim();
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || !label || seen.has(id)) return null;
    seen.add(id);
    items.push({
      id,
      label,
      buttonLabel: item.buttonLabel?.trim() || "Approve",
      declineButtonLabel: item.declineButtonLabel?.trim() || "Decline",
      details: item.details?.trim() || "",
      response: null,
    });
  }
  return { webhookUrl, webhookSecret, items };
}

export function dispatchActionWebhook(message, channel, action, response) {
  const url = message.actions?.webhookUrl;
  if (!url) return;
  const event = {
    id: crypto.randomUUID(),
    type: "message_action.responded",
    occurredAt: response.respondedAt.toISOString(),
    workspaceId: "workspace",
    channelId: String(channel._id),
    messageId: String(message._id),
    actionId: action.id,
    actionLabel: action.label,
    actionDetails: action.details || "",
    response: { value: response.value, label: response.label },
    user: { id: String(response.userId), username: response.username, displayName: response.displayName },
  };
  const secret = decryptAllureSecret(message.actions.webhookSecretCiphertext);
  if (!secret) {
    console.error(`Action webhook secret for message ${message._id} could not be decrypted`);
    return;
  }
  return deliverWebhook(url, secret, event, { redirect: "error" });
}
