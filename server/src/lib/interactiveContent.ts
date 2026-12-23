import crypto from "node:crypto";
import { z } from "zod";
import { decryptAllureSecret } from "../allure.js";
import { validWebhookUrl } from "../routes/mentionWebhooks.js";
import { deliverWebhook } from "./webhookDelivery.js";

export const interactiveId = z.string().max(64).trim().regex(/^[a-zA-Z0-9_-]+$/);
export const requiredText = (max: number) => z.string().max(max).trim().min(1);
export const optionalText = (max: number) => z.string().max(max).trim().default("");

export const webhookFields = {
  webhookUrl: z.string().max(2048).trim().refine(validWebhookUrl),
  webhookSecret: z.string().max(256).trim().min(16),
};

export function uniqueIds(items: { id: string }[]) {
  return new Set(items.map(item => item.id)).size === items.length;
}

export function dispatchInteractiveWebhook(config, message, channel, type, actor, occurredAt, details) {
  if (!config?.webhookUrl) return;
  const secret = decryptAllureSecret(config.webhookSecretCiphertext);
  if (!secret) {
    console.error(`Interactive webhook secret for message ${message._id} could not be decrypted`);
    return;
  }
  return deliverWebhook(config.webhookUrl, secret, {
    id: crypto.randomUUID(),
    type,
    occurredAt: occurredAt.toISOString(),
    workspaceId: "workspace",
    channelId: String(channel._id),
    messageId: String(message._id),
    user: { id: String(actor.userId), username: actor.username, displayName: actor.displayName },
    ...details,
  }, { redirect: "error" });
}
