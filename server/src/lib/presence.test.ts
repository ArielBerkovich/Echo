import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import { createPresenceTracker } from "./presence.js";

function setup(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: new Date("2026-01-01T00:00:00Z") });
  const publishOnline = t.mock.fn();
  const recordLastSeen = t.mock.fn(async () => {});
  const reportError = t.mock.fn();
  const fetchSockets = t.mock.fn(async () => []);
  const markers = new Map<string, Date>();
  const options = {
    fetchSockets, publishOnline, recordLastSeen, reportError,
    async findGraceUsers(since: Date) {
      return [...markers].filter(([, timestamp]) => timestamp > since).map(([userId]) => userId);
    },
    async markDisconnected(userId: string, timestamp: Date) {
      if (!(markers.get(userId) >= timestamp)) markers.set(userId, timestamp);
    },
  };
  const presence = createPresenceTracker(options);
  return {
    presence, publishOnline, recordLastSeen, reportError, fetchSockets,
    secondReplica: () => createPresenceTracker(options),
    async advance(ms: number) {
      t.mock.timers.tick(ms);
      await setImmediate();
    },
  };
}

test("records when the final connection dropped after a reconnect grace period", async (t) => {
  const { presence, publishOnline, recordLastSeen, advance } = setup(t);
  const disconnectedAt = new Date();
  presence.disconnected("user");
  await advance(4_999);
  assert.equal(recordLastSeen.mock.callCount(), 0);
  await advance(1);
  assert.deepEqual(recordLastSeen.mock.calls[0].arguments, ["user", disconnectedAt]);
  assert.deepEqual(publishOnline.mock.calls[0].arguments, [[]]);
});

test("keeps a user online when another device is connected anywhere in the cluster", async (t) => {
  const { presence, fetchSockets, publishOnline, recordLastSeen, advance } = setup(t);
  fetchSockets.mock.mockImplementation(async () => [{ data: { userId: "user" } }]);
  presence.disconnected("user");
  await advance(5_000);
  assert.equal(recordLastSeen.mock.callCount(), 0);
  assert.deepEqual(publishOnline.mock.calls[0].arguments, [["user"]]);
});

test("cancels a pending disconnect when the user reconnects", async (t) => {
  const { presence, fetchSockets, publishOnline, recordLastSeen, advance } = setup(t);
  presence.disconnected("user");
  await advance(1_000);
  fetchSockets.mock.mockImplementation(async () => [{ data: { userId: "user" } }]);
  presence.connected("user");
  await advance(5_000);
  assert.equal(fetchSockets.mock.callCount(), 1);
  assert.equal(recordLastSeen.mock.callCount(), 0);
  assert.deepEqual(publishOnline.mock.calls[0].arguments, [["user"]]);
});

test("keeps users in the published roster during the grace period", async (t) => {
  const { presence, fetchSockets, publishOnline, recordLastSeen, advance } = setup(t);
  presence.disconnected("user");
  fetchSockets.mock.mockImplementation(async () => [{ data: { userId: "other" } }]);
  presence.connected("other");
  await advance(1_000);
  assert.deepEqual(publishOnline.mock.calls[0].arguments, [["other", "user"]]);
  assert.equal(recordLastSeen.mock.callCount(), 0);
});

test("discards an in-flight offline lookup after the user reconnects", async (t) => {
  const { presence, fetchSockets, recordLastSeen, advance } = setup(t);
  let finishLookup;
  fetchSockets.mock.mockImplementationOnce(() => new Promise(resolve => { finishLookup = resolve; }));
  presence.disconnected("user");
  await advance(5_000);
  fetchSockets.mock.mockImplementation(async () => [{ data: { userId: "user" } }]);
  presence.connected("user");
  finishLookup([]);
  await advance(0);
  assert.equal(recordLastSeen.mock.callCount(), 0);
});

test("does not report a user offline when the cluster presence lookup fails", async (t) => {
  const { presence, fetchSockets, publishOnline, recordLastSeen, reportError, advance } = setup(t);
  const error = new Error("Presence lookup failed");
  fetchSockets.mock.mockImplementation(async () => { throw error; });
  presence.disconnected("user");
  await advance(5_000);
  assert.equal(recordLastSeen.mock.callCount(), 0);
  assert.equal(publishOnline.mock.callCount(), 0);
  assert.deepEqual(reportError.mock.calls[0].arguments, [error]);
});

test("includes another replica's reconnect grace in an unrelated roster update", async (t) => {
  const { presence, secondReplica, fetchSockets, publishOnline, recordLastSeen, advance } = setup(t);
  const otherReplica = secondReplica();
  presence.disconnected("user");
  await advance(200);
  fetchSockets.mock.mockImplementation(async () => [{ data: { userId: "other" } }]);
  otherReplica.connected("other");
  await advance(250);
  assert.deepEqual(publishOnline.mock.calls[0].arguments, [["other", "user"]]);
  fetchSockets.mock.mockImplementation(async () => [{ data: { userId: "user" } }]);
  otherReplica.connected("user");
  await advance(5_000);
  assert.equal(recordLastSeen.mock.callCount(), 0);
});

test("honors the latest disconnect grace when tabs on separate replicas close in sequence", async (t) => {
  const { presence, secondReplica, publishOnline, recordLastSeen, advance } = setup(t);
  const otherReplica = secondReplica();
  presence.disconnected("user");
  await advance(4_100);
  const finalDisconnect = new Date();
  otherReplica.disconnected("user");
  await advance(900);
  assert.deepEqual(publishOnline.mock.calls[0].arguments, [["user"]]);
  assert.equal(recordLastSeen.mock.callCount(), 0);
  await advance(4_100);
  assert.deepEqual(publishOnline.mock.calls[1].arguments, [[]]);
  assert.deepEqual(recordLastSeen.mock.calls[0].arguments, ["user", finalDisconnect]);
  assert.equal(recordLastSeen.mock.callCount(), 1);
});

test("expires the disconnect marker when the timer fires ahead of the wall clock", async (t) => {
  const { presence, recordLastSeen, advance } = setup(t);
  const disconnectedAt = new Date();
  presence.disconnected("user");
  t.mock.method(Date, "now", () => disconnectedAt.valueOf() + 4_999);
  await advance(5_000);
  assert.deepEqual(recordLastSeen.mock.calls[0].arguments, ["user", disconnectedAt]);
});
