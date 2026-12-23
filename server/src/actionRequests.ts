import crypto from "node:crypto";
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

export function sanitizeMessageActions(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.items)) return null;
  if (input.items.length < 1 || input.items.length > 5) return null;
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
  const payload = JSON.stringify(event);
  const timestamp = String(Date.now());
  const secret = decryptAllureSecret(message.actions.webhookSecretCiphertext);
  if (!secret) {
    console.error(`Action webhook secret for message ${message._id} could not be decrypted`);
    return;
  }
  const signature = crypto.createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  queueMicrotask(async () => {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const result = await fetch(url, {
          method: "POST",
          redirect: "error",
          headers: { "content-type": "application/json", "x-echo-event": event.type, "x-echo-delivery": event.id, "x-echo-timestamp": timestamp, "x-echo-signature": `sha256=${signature}` },
          body: payload,
          signal: AbortSignal.timeout(8000),
        });
        if (result.ok) return;
        console.warn(`Action webhook ${event.id} failed with ${result.status} (attempt ${attempt})`);
      } catch (error) {
        console.warn(`Action webhook ${event.id} failed (attempt ${attempt}):`, error?.message || error);
      }
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 250));
    }
  });
}
