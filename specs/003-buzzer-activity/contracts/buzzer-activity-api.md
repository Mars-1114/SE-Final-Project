# Buzzer Activity API Contract

These same-origin JSON routes extend the existing Express application. They use the authenticated 001 page identity and current Guided Notes managed by 002. JSON responses use `Cache-Control: no-store`. User-facing errors are Traditional Chinese.

## Authentication and visibility

- Protected JSON requests include `X-Page-Id` and the matching `auth_session_<pageId>` HttpOnly cookie. The server selects only that exact cookie and revalidates it with the 001 session registry on every request and immediately before a serialized mutation.
- EventSource requests use the non-secret `pageId` query parameter and matching page-named cookie, following 001's auth SSE validation. A session-revoked/expired page cannot fetch or mutate activity state.
- Role and group come only from the validated server session. A browser cannot choose its role or group.
- Teacher responses may include every current group submission, answer count, rank, submission time and activity rate. Student responses are built from the phase-specific whitelist below. In ended phases, the successful answer and group may belong to another group.
- The SSE stream sends only activity identity/revision notifications. It never carries answer text, group counts or ranks. After each notification, the client obtains a new role-scoped view through `GET /api/buzzer-activity/current`.
- No route lists archived activities or returns archived activity records. An archived activity ID is rejected by all current-activity mutations.
- Do not log request bodies, answer text, drafts, session identifiers, cookies, operation IDs, encryption key material, or decrypted classroom state.

Errors use `{ "error": "繁體中文訊息", "code": "STABLE_CODE" }`. Stale-state responses may include a safe current view for the authorized caller.

## Current activity view

### `GET /api/buzzer-activity/current`

Returns `200 OK` with a view DTO generated for the validated identity. If no current activity exists, return `{ "activity": null }`.

Teacher current-activity views include a public view `revision` and a separate opaque `phaseRevision` for lifecycle commands. The rushing view includes phase, current activity/round identity, question state, current submitted-group count per selected question, submissions with group, answer, remaining time at receipt, status/rank, and summary rates where applicable. Teacher preparation/end views include the questions, previous round results and activity summary. The teacher may see details needed to return any permitted answer.

Student view is phase-specific:

- Preparation: waiting state only; no questions, answer fields, counts, ranks or other-group data.
- Rushing/paused: selected questions, shared remaining time, this group's own submitted answer/status and answer-entry capabilities. Clock data includes the current projection floor and storage-blocked status. No counts, ranks, results or other-group data.
- Round-ended/final activity-ended: read-only successful answer and group for each question. Do not include submission records, receipt times, own submission status, counts, rates or ranks.

The server derives the group and filters the result before serialization. Do not build a broad teacher DTO in the browser and hide fields with CSS.

## Activity event stream

### `GET /api/buzzer-activity/events?pageId=<pageId>`

Open an authenticated same-origin Server-Sent Events stream. Validate the page ID, select only its matching cookie, validate the session, and attach the connection to the current activity event hub. Send `event: activity-changed` with only:

```json
{ "activityId": "opaque-activity-id-or-null", "revision": "opaque-view-revision" }
```

Keep one active current-view GET per authenticated page session. A changed activity ID or view revision, reconnect, or a successful local mutation supersedes an earlier GET. Retire it immediately and coalesce superseding triggers in the same client turn into one replacement. Compare SSE hints with the latest known activity ID and opaque view revision. Repeated hints for that pair, including clock hints, set one pending refresh without canceling the active GET or resetting its deadline. An otherwise current authorized response can render before the pending refresh runs. Mutation receipts report their own outcomes and trigger refresh without replacing the snapshot. Keep controls disabled after reconnect until a fresh authorized view is applied. Clock checkpoint and block/recovery notifications use the same revision-only payload.

Allow each active GET 800 ms from dispatch through response-body parsing. On timeout, request transport cancellation and release the logical request slot without waiting for the transport. If a refresh is pending, start one replacement immediately. Otherwise, schedule one retry after 250 ms. A new refresh trigger may consume that retry and start one GET immediately. Preserve the last authorized view and disable mutations with a Traditional Chinese refresh status until a fresh authorized snapshot applies. Ignore data and errors from retired requests, even if cancellation is ineffective. On session change, invalidation or unmount, clear the view, cancel request and retry timers, and ignore old-session completions. Use `正在重新取得搶答狀態，請稍候。` while recovering. This is a client-side deadline for the current view request and never retries a mutation.

Send periodic empty heartbeats and close the response on client disconnect. The separate 001 authentication stream remains responsible for session replacement and expiry. Detailed event delivery is best-effort; the protected GET is authoritative.

## Start a round

### `POST /api/buzzer-activity/current/rounds`

Teacher request:

```json
{
  "activityId": "opaque-current-activity",
  "expectedPhaseRevision": "opaque-phase-revision",
  "questionNumbers": ["1", "3"],
  "durationMinutes": 10
}
```

Validate `expectedPhaseRevision` against the current preparation phase before starting. Validate a non-empty, distinct question selection belonging to the current activity and not present in `usedQuestionNumbers`. Accept only an integer duration from 1 through 180. Commit the new round and mark its questions used in one state save. Return the updated teacher view and broadcast the new revision only after the save succeeds.

## Pause, continue, and end a round

- `POST /api/buzzer-activity/current/rounds/{roundId}/pause`
- `POST /api/buzzer-activity/current/rounds/{roundId}/continue`
- `POST /api/buzzer-activity/current/rounds/{roundId}/end`

Each teacher request contains `activityId` and `expectedPhaseRevision`, with the round ID in the path. Validate the current activity, round, allowed phase and phase revision inside the queue. Only successful lifecycle transitions, including restart recovery, rotate `phaseRevision`. Student submits, recalls, teacher answer returns and clock checkpoints may update the view without invalidating an otherwise valid phase command. Pause saves the remaining time at its receive tick after earlier eligible batches settle. Continue starts from the saved value. End persists the result after earlier eligible batches settle. Reject stale lifecycle commands even when the phase label has since returned to the same value. Return the authorized updated view after commit.

## End the activity or return to preparation

- `POST /api/buzzer-activity/current/finish`: Teacher-only, valid only in `preparing`; permanently enters `finished`, sets `finalizedAt`, and releases the 002 activity-use guard. The activity cannot return to preparation or start another round. Teacher answer returns remain available.
- `POST /api/buzzer-activity/current/return-to-preparation`: Teacher-only, valid only from `round-ended`; preserves the round and used questions, changes the phase to `preparing`, and keeps the 002 use guard active.

Both operations contain `activityId` and `expectedPhaseRevision`. Validate and commit them through the same lifecycle rules. Answer return below continues to use the public view `expectedRevision` because it acts on a specific visible answer.

## Submit one or more answers

### `POST /api/buzzer-activity/current/rounds/{roundId}/submissions`

Student request:

```json
{
  "activityId": "opaque-current-activity",
  "operationId": "opaque-client-operation-id",
  "answers": [
    { "questionNumber": "1", "answer": "學生答案" },
    { "questionNumber": "3", "answer": "另一個答案" }
  ]
}
```

The server derives `groupCode` from the session. Capture one monotonic receive timestamp, remaining time and receive sequence for the complete batch at ingress, before asynchronous work. Seal same-tick admissions before settling them. At equal receive time, a valid teacher pause/end that commits successfully has priority. Among student batches, compare the authenticated group code ascending and use receive sequence to break a same-group tie. Require each included answer to be 1–2,000 characters after trimming and to refer to a selected question for this round. The client sends only filled and valid answers; blank drafts are omitted. If every answer is blank/invalid, no batch is sent and the UI shows the specified error. A malformed envelope or included entry, duplicate question number within the request, or question not selected in the target round rejects the whole request without a write.

Accept a batch only when its receive time is at or before the server deadline, round admission is open, and no earlier or equal-time teacher pause/end has successfully closed it. Reject an unauthorized, stale or failed teacher command without suppressing an eligible batch. Apply automatic expiry only after its entire inclusive cutoff tick is settled, and discard expiry for an obsolete phase generation or deadline. After admission, recheck each question against the group's committed submission state. An already-submitted answer yields `ANSWER_ALREADY_SUBMITTED`, and a teacher-returned answer yields `ANSWER_RETURNED`. Skip those items without changing prior submissions or contributing to rank snapshots. Process the eligible subset in round display order, updating each winner before the next eligible item. Eligible answers share the batch receive time. Commit them and the complete per-item receipt atomically even if processing finishes beyond the deadline or phase change.

A committed request returns `200 OK` with `results` in round display order. Each item has `questionNumber` and `status` (`accepted` or `rejected`). Rejected items carry a stable `code` and a Traditional Chinese `error`. If all items conflict, return `409` with the same `results` array and the first rejection's `code` and `error` in display order. Do not save answers or an operation receipt in that case. A single-question submission follows the same rules. Receipts contain no answer text, ranks or current-view snapshot.

After validating the session and current activity/round target, look up committed receipts by group/activity and `operationId` before checking mutable admission and question eligibility. An identical retry returns the saved receipt without reranking or duplicating entries. A reused ID with different normalized request content returns `IDEMPOTENCY_CONFLICT`. Persist every item outcome with the eligible subset before returning success. An all-conflict response performs no durable write. Use a fresh ID for a deliberate submission after changing answers or resolving a conflict.

## Recall an answer

### `DELETE /api/buzzer-activity/current/rounds/{roundId}/submissions/{questionNumber}`

Student request body contains `{ "activityId": "..." }`. The server uses the authenticated group and allows recall only while that same round is rushing and the target is its currently submitted, not returned answer. A successful recall removes the answer from current ranking/count/rate, clears its text, and preserves a recall tombstone. The group may then edit and resubmit while the round accepts answers. Paused, expired, ended, wrong-round, stale-activity and other-group requests are rejected without changing the saved answer.

## Return an answer

### `POST /api/buzzer-activity/current/answers/return`

Teacher request:

```json
{
  "activityId": "opaque-current-activity",
  "expectedRevision": "opaque-activity-revision",
  "roundId": "opaque-round-id",
  "questionNumber": "1",
  "groupCode": "G02"
}
```

The server permits return only for the current round while rushing/paused, or any ended round when the activity is in `round-ended` or `finished`. Preparation does not permit return. A valid return locks the group/question attempt and removes it from winner eligibility. If it was the current winner, promote the next ranked `submitted` attempt; otherwise keep the current winner. Returned submissions remain in the teacher detail and answer-rate numerator. Recompute rates, commit, then notify all pages.

## Student draft behavior

Unsubmitted drafts are not an API resource. Store them only in the original page's `sessionStorage` using a page/activity/round namespace. On refresh, first reacquire the 001 page lock and session, then call the protected current-view route. Restore only if the same group, activity and round are still rushing or paused. Clear the draft on logout/session invalidation, page identity rotation, activity replacement, or round end. No draft field is included in SSE, server persistence, logs or other page responses.

## Restart recovery

The server loads the current encrypted aggregate before listening for activity requests. It converts any persisted `running` round to `paused` with the last checkpoint value, leaves already paused rounds paused, and writes that recovered phase before serving the activity. It does not subtract downtime. Attempt a checkpoint every four seconds and save remaining time on phase transitions. The clock cannot advance more than 5,000 ms from its last committed checkpoint. At a positive floor with no fresh commit, keep the round in its current phase and freeze the shared countdown. New round mutations receive `STORAGE_UNAVAILABLE`. The authorized snapshot exposes the clock floor and blocked status, and pages cap local projection at that floor. The countdown resumes from the frozen value only after a new checkpoint commits, with a rebased deadline. During a storage hold, tell users `暫時無法儲存搶答進度，倒數已停住。儲存恢復後會繼續。` Earlier eligible requests keep their established order and still require a successful durable commit. A zero floor still uses normal deadline settlement. Sessions are not persisted by 001, so all users authenticate again; only the teacher can continue a recovered round.

## Error codes

| Code | HTTP | Meaning |
|---|---:|---|
| `INVALID_ACTIVITY_REQUEST` | 400 | Missing/invalid request fields or unsupported payload. |
| `INVALID_QUESTION_SELECTION` | 400 | Empty, duplicate, used, absent, or stale question selection. |
| `INVALID_DURATION` | 400 | Duration is not an integer from 1 through 180. |
| `INVALID_ANSWER` | 400 | Included answer is blank after trimming, over 2,000 characters, or invalid; no batch item is partially committed. |
| `ACTIVITY_NOT_FOUND` | 404 | No current activity exists. |
| `STALE_ACTIVITY` | 409 | Request targets a prior activity, phase revision for a lifecycle command, or view revision for answer return. Refresh the current view. |
| `INVALID_PHASE` | 409 | Operation is not allowed in the current phase. |
| `ROUND_NOT_FOUND` | 404 | Round is not part of the current activity. |
| `SUBMISSION_CLOSED` | 409 | Submission/recall was received after its deadline or during a disallowed phase. |
| `ANSWER_ALREADY_SUBMITTED` | 409 or per-item | Group already has a current submission and must recall it before editing. |
| `ANSWER_RETURNED` | 409 or per-item | Teacher returned this group/question; it cannot be resubmitted. |
| `IDEMPOTENCY_CONFLICT` | 409 | An operation ID was reused with a different payload. |
| `STORAGE_UNAVAILABLE` | 503 | Encrypted state could not be read or saved, or the shared countdown is temporarily frozen while waiting for a durable checkpoint. Show an actionable Traditional Chinese message and preserve drafts. |
| `AUTH_REQUIRED` | 401/409 | 001 session is missing, expired, replaced or page-bound elsewhere. |
| `ROLE_FORBIDDEN` | 403 | Authenticated role/group is not permitted to perform the action. |

All errors preserve the last committed classroom state and use actionable Traditional Chinese text. No response includes another session's identity, secret keys, decrypted file data, or archived activity data.

