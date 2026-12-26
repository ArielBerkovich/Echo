import { ScheduledMessage } from "./models/ScheduledMessage.js";
import { canPostToChannel, Channel } from "./models/Channel.js";
import { notifyScheduleChanged } from "./services/scheduledMessageService.js";
import { sendMessage } from "./services/messageService.js";
import { retryPendingAzureDevOpsEvents } from "./azureDevOps.js";
import { notifyAllureReports } from "./routes/allure.js";
import { notifyAzureWorkItemTokenExpiry } from "./azureWorkItems.js";
import { scheduledClaimFilter, scheduledFailureUpdate, scheduledIdempotencyKey } from "./lib/scheduledRetry.js";
import { postDailyCelebrations } from "./services/celebrationService.js";

const TICK_MS = Math.max(250, Number(process.env.SCHEDULER_TICK_MS) || 15000); // check for due messages on a fixed cadence
const LEASE_MS = Math.max(TICK_MS * 2, 60_000);

async function dispatchDue() {
  // Claim each row atomically. This makes it safe for every server replica to
  // run the scheduler: only one replica owns a due message at a time.
  for (let i = 0; i < 50; i += 1) {
    const now = new Date();
    const leaseUntil = new Date(now.getTime() + LEASE_MS);
    const sm = await ScheduledMessage.findOneAndUpdate(
      scheduledClaimFilter(now),
      { $set: { dispatchLeaseUntil: leaseUntil } },
      { sort: { scheduledFor: 1 }, new: true }
    );
    if (!sm) break;

    const channel = await Channel.findById(sm.channel).catch(() => null);
    const canSend =
      channel &&
      (channel.type === "public" || channel.members.some((m) => m.equals(sm.author))) &&
      canPostToChannel(channel, sm.author);
    // Drop messages that can no longer be delivered (channel gone / left).
    if (!canSend) {
      const removed = await ScheduledMessage.deleteOne({ _id: sm._id, dispatchLeaseUntil: leaseUntil });
      if (removed.deletedCount) notifyScheduleChanged(sm);
      continue;
    }
    try {
      await sendMessage({
        channel,
        authorId: sm.author,
        body: sm.body,
        parentId: sm.parentId,
        attachments: sm.attachments,
        idempotencyKey: scheduledIdempotencyKey(sm._id),
      });
      const removed = await ScheduledMessage.deleteOne({ _id: sm._id, dispatchLeaseUntil: leaseUntil });
      if (removed.deletedCount) notifyScheduleChanged(sm);
    } catch (err) {
      // Transient failure — leave it queued and retry on the next tick.
      const retry = scheduledFailureUpdate(sm.attemptCount || 0, err, now);
      console.error(`scheduled dispatch failed (attempt ${retry.attemptCount}, ${retry.status}):`, err.message);
      const result = await ScheduledMessage.updateOne(
        { _id: sm._id, dispatchLeaseUntil: leaseUntil },
        { $set: { dispatchLeaseUntil: null, ...retry } }
      ).catch(() => null);
      if (result?.modifiedCount && retry.status === "failed") notifyScheduleChanged(sm);
    }
  }
}

export function startScheduler() {
  let running = false;
  setInterval(async () => {
    if (running) return; // avoid overlapping runs
    running = true;
    const celebrations = postDailyCelebrations().catch((err) => {
      console.error("daily celebration dispatch failed:", err.message);
    });
    try {
      await dispatchDue();
      await retryPendingAzureDevOpsEvents();
      await notifyAllureReports();
      await notifyAzureWorkItemTokenExpiry();
    } catch (err) {
      console.error("scheduler tick error:", err.message);
    } finally {
      await celebrations;
      running = false;
    }
  }, TICK_MS);
}
