# Message reminder QA

The reminder suite exercises the running web client, authenticated API,
MongoDB persistence, Socket.IO events, and file storage. Its dedicated
configuration runs the same scenarios in Chromium and Firefox, one worker
at a time to avoid sharing mutable fixtures between tests.

## Run

Start Echo using the repository's Docker Compose or local UI workflow, then:

```sh
cd client
npx playwright install chromium firefox
ECHO_E2E_BASE_URL=http://127.0.0.1:8090 npm run test:e2e:reminders
```

For host Vite, use `http://127.0.0.1:5173` instead. An independently exposed
backend can be selected with `ECHO_E2E_API_BASE_URL`.

## Coverage

- Create from a message menu, quick presets, custom local dates, cancellation,
  Undo, reload persistence, and rescheduling without creating duplicates.
- Due and Upcoming views, completion, snooze, and navigation to channels,
  direct messages, and thread replies.
- Multiple overdue reminders, a twelve-item backlog, dismissal without
  completion, and badges that follow the remaining due items.
- Background notification preferences, notification-click navigation, one
  alert across two tabs, and completion synchronization between tabs.
- Offline catch-up, failed list loads, failed create/snooze/complete actions,
  retry after a lost successful claim response, and recovery after reload.
- Delayed claim responses arriving after completion or rescheduling;
  concurrent scheduling requests; Undo after another tab reschedules.
- Edited and deleted source messages and immediate removal of private
  content when channel access is revoked.
- Maximum-length messages, combined Unicode emoji, long participant names,
  attachment-only messages, and source markup that must not execute.
- Desktop, short desktop, phone, overflow navigation, keyboard order, popup
  placement, and controls that remain reachable with long content.
- Both daylight-saving transitions, rejection of nonexistent local times,
  inaccurate device clocks, and scheduling before server time finishes loading.
- Missing secure-context `randomUUID` and unavailable session-storage writes.

## Defects reproduced and corrected

| Defect | Correction |
| --- | --- |
| A delayed claim response could resurrect a completed or snoozed alert. | Verify the current reminder ID and schedule before presenting the response. |
| Losing a response after a successful claim permanently suppressed the alert. | Retry with an idempotent delivery key; retain pending keys through a reload in the same tab. |
| Visible reminders retained stale edited, deleted, or access-revoked content until the next poll. | Apply relevant socket updates and immediately scrub deleted or revoked source content. |
| Truncated previews lacked an ellipsis and could split combined emoji. | Truncate by grapheme, signal truncation, and constrain the visible preview while keeping controls accessible. |
| Undo could delete a newer schedule created in another tab. | Conditionally undo only the schedule that produced the confirmation. |
| Nonexistent daylight-saving times silently shifted to another local time. | Reject normalized local input and preserve the form for correction. |
| A wrong device clock could schedule “in 30 minutes” years ahead. | Calculate presets from server time plus monotonic elapsed time; wait for the initial server clock before enabling scheduling. |

## Test boundaries

Desktop notification delivery is captured at the OS bridge. Tests verify
Echo's notification payload, preferences, callbacks, and deduplication;
they do not exercise a real operating-system notification center. Mobile
coverage uses browser viewports rather than physical devices.

Reminders are checked while Echo is running and catch up on reconnect.
There is no background push service for a fully closed application.
