import { it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createServer } from "node:http";
import { dispatchActionWebhook } from "../actionRequests.js";
import { dispatchQuestionnaireWebhook } from "../questionnaire.js";
import { encryptAllureSecret } from "../allure.js";

it("delivers signed questionnaire answers and retries with the same delivery ID", async () => {
  const secret = "test-signing-secret";
  const received = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ headers: req.headers, body: Buffer.concat(chunks).toString() });
    res.writeHead(received.length === 1 ? 503 : 200).end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    await dispatchQuestionnaireWebhook({
      _id: "message", questionnaire: {
        webhookUrl: `http://127.0.0.1:${server.address().port}`,
        webhookSecretCiphertext: encryptAllureSecret(secret),
        questions: [{ id: "q", prompt: "Pick", options: [{ id: "a", label: "A" }] }],
      },
    }, { _id: "channel" }, {
      userId: "user", username: "alice", displayName: "Alice", submittedAt: new Date(),
      answers: [{ questionId: "q", optionIds: ["a"], customAnswer: "" }],
    });
    assert.equal(received.length, 2);
    assert.deepEqual(received[0], received[1]);
    const { headers, body } = received[0];
    assert.equal(headers["x-echo-signature"], "sha256=" + crypto.createHmac("sha256", secret).update(`${headers["x-echo-timestamp"]}.${body}`).digest("hex"));
    const event = JSON.parse(body);
    assert.equal(event.type, "message_questionnaire.submitted");
    assert.equal(event.messageId, "message");
    assert.equal(event.channelId, "channel");
    assert.equal(event.user.id, "user");
    assert.deepEqual(event.answers[0].selectedOptionIds, ["a"]);
    assert.deepEqual(event.answers[0].selectedOptions, ["A"]);
    assert.equal(headers["x-echo-delivery"], event.id);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

it("stops after three failed action deliveries with a stable signed payload", async () => {
  const secret = "test-signing-secret";
  const received = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ headers: req.headers, body: Buffer.concat(chunks).toString() });
    res.writeHead(503).end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    await dispatchActionWebhook({
      _id: "message", actions: {
        webhookUrl: `http://127.0.0.1:${server.address().port}`,
        webhookSecretCiphertext: encryptAllureSecret(secret),
      },
    }, { _id: "channel" }, { id: "jenkins", label: "Jenkins access" }, {
      userId: "user", username: "alice", displayName: "Alice",
      value: "declined", label: "Declined", respondedAt: new Date(),
    });
    assert.equal(received.length, 3);
    const { headers, body } = received[0];
    for (const attempt of received) {
      assert.equal(attempt.body, body);
      assert.equal(attempt.headers["x-echo-delivery"], headers["x-echo-delivery"]);
      assert.equal(attempt.headers["x-echo-signature"], headers["x-echo-signature"]);
    }
    assert.equal(headers["x-echo-signature"], "sha256=" + crypto.createHmac("sha256", secret).update(`${headers["x-echo-timestamp"]}.${body}`).digest("hex"));
    assert.equal(headers["x-echo-event"], "message_action.responded");
    const event = JSON.parse(body);
    assert.equal(event.actionId, "jenkins");
    assert.equal(event.response.value, "declined");
    assert.equal(event.user.id, "user");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

it("sends the configured action ID and button choice to the webhook", async () => {
  let event;
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    event = JSON.parse(Buffer.concat(chunks).toString());
    res.writeHead(204).end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const choice = { value: "always_accept", label: "Always accept" };
    await dispatchActionWebhook({
      _id: "message", actions: {
        webhookUrl: `http://127.0.0.1:${server.address().port}`,
        webhookSecretCiphertext: encryptAllureSecret("test-signing-secret"),
      },
    }, { _id: "channel" }, { id: "access", label: "File access" }, {
      ...choice, userId: "user", username: "alice", displayName: "Alice", respondedAt: new Date(),
    });
    assert.equal(event.actionId, "access");
    assert.deepEqual(event.response, choice);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
