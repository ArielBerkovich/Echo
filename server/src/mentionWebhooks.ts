import crypto from "crypto";
import { MentionWebhook } from "./models/MentionWebhook.js";
import { User } from "./models/User.js";
import { config } from "./config.js";

import { deliverWebhook } from "./lib/webhookDelivery.js";

export function mentionWebhookSigningSecret(userId) {
  return crypto.createHmac("sha256", config.jwtSecret).update(`mention-webhook:${userId}`).digest("base64url");
}

export function webhookRecipients(message, channel, authorId) {
  const author = String(authorId);
  const recipients = new Map((message.mentionedUserIds || []).map((userId) => [String(userId), "user_mentioned"]));
  // A direct conversation delivers to every other participant, including a
  // group DM. Direct delivery takes precedence when a recipient is also
  // mentioned in the same message.
  if (channel.type === "dm") {
    for (const memberId of channel.members || []) {
      const userId = String(memberId);
      if (userId !== author) recipients.set(userId, "direct_message");
    }
  }
  recipients.delete(author);
  return recipients;
}

// Delivery is deliberately asynchronous so a receiver cannot delay normal
// message sending. Recipients are explicit mentions or DM participants.
export function dispatchMentionWebhooks({ message, channel, author }) {
  if (!message.mentionedUserIds?.length && channel.type !== "dm") return;
  queueMicrotask(() => void dispatch({ message, channel, author }).catch((error) => {
    console.error("Could not dispatch mention webhooks:", error);
  }));
}

async function dispatch({ message, channel, author }) {
  const recipientEvents = webhookRecipients(message, channel, author._id);
  if (!recipientEvents.size) return;
  const recipientIds = [...recipientEvents.keys()];
  const [webhooks, recipients] = await Promise.all([
    MentionWebhook.find({ user: { $in: recipientIds }, enabled: true }),
    User.find({ _id: { $in: recipientIds } }),
  ]);
  const recipientsById = new Map(recipients.map((recipient) => [recipient._id.toString(), recipient]));
  for (const webhook of webhooks) {
    const recipient = recipientsById.get(webhook.user.toString());
    if (!recipient) continue;
    const event = {
      id: crypto.randomUUID(),
      type: recipientEvents.get(recipient._id.toString()),
      occurredAt: new Date().toISOString(),
      recipient: recipient.toPublicJSON(),
      message: message.toPublicJSON(),
      channel: channel.toPublicJSON(),
      author: author.toPublicJSON(),
    };
    void deliverWebhook(webhook.url, mentionWebhookSigningSecret(recipient._id.toString()), event);
  }
}
