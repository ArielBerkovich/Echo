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

export const messageActionsSchema = z.object({
  webhookUrl: z.string().max(2048),
  webhookSecret: z.string().min(16).max(256),
  items: z.array(z.object({ id: z.string().min(1).max(64), label: z.string().min(1).max(100), buttonLabel: z.string().max(32).optional(), declineButtonLabel: z.string().max(32).optional(), details: z.string().max(500).optional() })).min(1).max(5),
});

export function sanitizeMessageActions(input) {
  const parsed = messageActionsSchema.safeParse(input);
  if (!parsed.success) return null;
  input = parsed.data;
  const webhookUrl = String(input.webhookUrl || "").trim();
  const webhookSecret = String(input.webhookSecret || "").trim();
  if (!validWebhookUrl(webhookUrl) || webhookSecret.length < 16 || webhookSecret.length > 256) return null;
  const seen = new Set();
  const items = input.items.map((item) => {
    const id = String(item?.id || "").trim().slice(0, 64);
    const label = String(item?.label || "").trim().slice(0, 100);
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || !label || seen.has(id)) return null;
    seen.add(id);
    return { id, label, buttonLabel: String(item?.buttonLabel || "Approve").trim().slice(0, 32) || "Approve", declineButtonLabel: String(item?.declineButtonLabel || "Decline").trim().slice(0, 32) || "Decline", details: String(item?.details || "").trim().slice(0, 500), response: null };
  });
  return items.some((item) => !item) ? null : { webhookUrl, webhookSecret, items };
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
