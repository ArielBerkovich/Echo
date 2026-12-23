import crypto from "node:crypto";

const DELIVERY_TIMEOUT_MS = 8_000;
const DELIVERY_ATTEMPTS = 3;

function signature(secret, timestamp, payload) {
  return crypto.createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
}

export async function deliverWebhook(url, secret, event, { redirect = "follow" } = {}) {
  const payload = JSON.stringify(event);
  const timestamp = String(Date.now());
  for (let attempt = 1; attempt <= DELIVERY_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: "POST",
        redirect,
        headers: {
          "content-type": "application/json",
          "x-echo-event": event.type,
          "x-echo-delivery": event.id,
          "x-echo-timestamp": timestamp,
          "x-echo-signature": `sha256=${signature(secret, timestamp, payload)}`,
        },
        body: payload,
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      });
      if (response.ok) return;
      console.warn(`Webhook delivery ${event.id} failed with ${response.status} (attempt ${attempt})`);
    } catch (error) {
      console.warn(`Webhook delivery ${event.id} failed (attempt ${attempt}):`, error?.message || error);
    }
    if (attempt < DELIVERY_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, attempt * 250));
  }
}
