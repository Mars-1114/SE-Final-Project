# Data Model: 003 - Buzzer Activity

## Encrypted classroom state

Extend the plaintext inside the existing AES-256-GCM envelope in `data/guided-notes.enc`. The version-2 payload contains one current Guided Notes state and the current/archive activity records. The outer envelope remains authenticated and encrypted with `GUIDED_NOTES_ENCRYPTION_KEY`; no answer, activity record, or draft is stored in plaintext files.

| Field | Type | Rules |
|---|---|---|
| `formatVersion` | integer | `2` for the current payload. The reader accepts the existing version-1 notes-only payload and upgrades it on the next successful write. |
| `classroomRevision` | opaque string | Changes on every aggregate commit, including activity checkpoints. Never exposed as a secret or used as an authorization credential. |
| `guidedNotesState` | object | The existing 002 `{ revision, currentNote }` state; activity-only writes preserve its note revision. |
| `currentActivityId` | opaque string or `null` | Identifies the only activity available through the current-activity routes. |
| `activities` | `BuzzerActivityRecord[]` | Retains all activity records, encrypted. No history-list or old-activity route is exposed. |

**Invariants**:

- Current Guided Notes, active activity, checkpoint and archived activity updates share one encrypted atomic write and one in-process mutation coordinator.
- A successful Guided Notes import creates its new activity in `preparing` in the same commit. The previously current activity is archived only if it was finally ended; the active-use guard rejects replacement while it is unfinished.
- Failed import, activity transition, batch write, checkpoint, or encryption operation does not replace the last valid aggregate. The caller is not told a write succeeded unless it was committed.
- Every route checks the expected current activity ID; a stale page cannot read or change an archived activity through the current interface.
- Read and mutation responses expose only view DTOs. The aggregate and archived records never cross the API boundary.

## Current Guided Notes state

The `guidedNotesState` retains the existing 002 fields and validation rules. The active activity keeps its own immutable copy of the note identity, title and question number/text/display order so a later import cannot alter an archived activity's answer record. The existing 002 API still returns only the current note and its note revision.

## BuzzerActivityRecord

One activity is created for each successfully confirmed Guided Notes import.

| Field | Type | Rules |
|---|---|---|
| `id` | opaque string | Server-generated. A new successful import creates a new ID. |
| `revision` | opaque string | View revision for public state changes, refresh notifications and answer-return preconditions. |
| `phaseRevision` | opaque string | Teacher-only lifecycle generation. Rotates on a successful phase or current-round transition, including restart recovery. Submissions, recalls, answer returns and checkpoints leave it unchanged. |
| `guidedNotesId` | opaque string | Identifies the source note snapshot used for this activity. |
| `guidedNotesName` | string | Snapshot of the teacher-visible name at activity creation. |
| `questionSnapshot` | `ActivityQuestion[]` | Contains the imported question number, text and display order; does not depend on later note edits. |
| `usedQuestionNumbers` | canonical decimal string set | A number enters this set only when its round starts. A started question cannot be selected again in the same activity. |
| `phase` | enum | `preparing`, `rushing`, `paused`, `round-ended`, or `finished`. `finished` is terminal for starting rounds and returning to preparation. |
| `currentRoundId` | opaque string or `null` | Identifies the active or just-ended round while applicable. |
| `createdAt` | server timestamp | Set when import and activity creation commit. |
| `finalizedAt` | server timestamp or `null` | Set only when the teacher ends the activity from preparation. It releases the 002 activity-use guard. |
| `rounds` | `BuzzerRound[]` | Contains completed and current rounds in display/creation order. |

**Invariants**:

- At most one activity is current. Only that activity is returned to the teacher/student interface.
- A `round-ended` activity may return to preparation. Its current Guided Notes remains protected from mutation. A `finished` activity cannot start another round or return to preparation, but the teacher can still return an answer from its summary.
- A new activity replaces the current interface target only as part of a successful new-note import. The older activity and all its records remain encrypted and inaccessible through the MVP UI.
- The 002 `ActivityUseGuard` is true from activity creation through finalization; an individual round ending does not release it.

## ActivityQuestion

| Field | Type | Rules |
|---|---|---|
| `questionNumber` | canonical decimal string | Copied from the current Guided Notes; unique in that note. |
| `text` | string | Immutable activity snapshot; rendered as inert text. |
| `displayOrder` | positive integer | Preserves the selected question ordering used for batch processing. |

## BuzzerRound

| Field | Type | Rules |
|---|---|---|
| `id` | opaque string | Server-generated within the activity. |
| `questionNumbers` | string array | Non-empty, distinct, all present in the activity snapshot and not previously used. Its order is the display and batch-processing order. |
| `durationMinutes` | integer | 1–180 inclusive. |
| `status` | enum | `running`, `paused`, or `ended`. |
| `remainingAtCheckpointMs` | non-negative integer | Last durably saved sample of the authoritative remaining time. Written at phase transitions, with a checkpoint attempted every four seconds while running. A delayed or failed attempt leaves the last committed value in force. |
| `checkpointedAt` | server timestamp | Time of the last durable timer checkpoint. Downtime is not subtracted during recovery. |
| `startedAt`, `endedAt` | server timestamps or `null` | Server-recorded lifecycle times; no browser timestamp is trusted. |
| `submissions` | `GroupSubmission[]` | Accepted attempts for questions in this round, including returned attempts and recall tombstones. |
| `operations` | `BatchOperation[]` | Durable idempotency outcomes for accepted answer batches. |

The runtime derives one monotonic authoritative countdown `R` from the running segment. With last committed checkpoint `D`, maintain `max(0, D - 5000) ≤ R ≤ D` in milliseconds. Sample `R` under the shared coordinator and extend the countdown budget only after that sample commits. At a positive floor without a fresh commit, hold `R` constant, reject new round mutations and retry the checkpoint. Resume from the held value after a successful commit. Clock projection metadata is derived for authorized rushing/paused views. A zero floor follows inclusive deadline ordering. At startup, recover an active `running` round to `paused` at `D`, rotate its phase revision and commit before serving. An already paused round retains its exact saved value. The teacher must log in again and explicitly continue.

## BatchOperation

| Field | Type | Rules |
|---|---|---|
| `operationId` | opaque client-generated ID | Required for batch submit. Unique within activity and student group. Reusing it with an identical payload returns the prior result; a different payload is rejected. |
| `groupCode` | string | Derived from the validated server session; never accepted from the request body. |
| `receivedAt` | server timestamp | One timestamp shared by all answers in the batch. |
| `receiveSequence` | positive integer | Server-assigned tie breaker within the same authenticated group. Equal-time batches from different groups use group code before receive sequence. Operation ID remains the replay key. |
| `remainingTimeAtReceiveMs` | non-negative integer | One shared remaining-time value captured for the batch. |
| `requestFingerprint` | digest | Covers the target round and the normalized full requested batch, including rejected items. Stored only in the encrypted aggregate. |
| `questionNumbers` | string array | Eligible answers committed by the operation in round display order. |
| `result` | per-question receipt | Each requested question has an accepted/rejected outcome and a code on rejection. Save with the committed subset. Receipts contain no answer text, ranking or view snapshot. All-conflict batches have no stored operation. |

## GroupSubmission

| Field | Type | Rules |
|---|---|---|
| `id` | opaque string | Server-generated identity for one accepted group/question attempt. |
| `operationId` | opaque string | References the accepted batch that created this attempt. |
| `roundId` | opaque string | Must belong to the current activity. |
| `questionNumber` | canonical decimal string | Must be selected for this round. |
| `groupCode` | string | Derived from the active student session. |
| `answerText` | string or `null` | 1–2,000 characters after trimming; recalled attempts erase the answer text and keep only a non-displayable tombstone. |
| `receivedAt` | server timestamp | Shared batch receive time, captured before queue wait. |
| `receiveSequence` | positive integer | Orders accepted operations with equal receive time. |
| `remainingTimeAtReceiveMs` | non-negative integer | Shared across the entire batch. |
| `successfulCountSnapshot` | non-negative integer | This group's current activity wins immediately before this answer is ranked. Immutable once assigned. |
| `status` | enum | `submitted`, `recalled`, or `returned`. A return permanently prevents the group resubmitting that question. |
| `recalledAt`, `returnedAt` | server timestamps or `null` | Set only on the corresponding transition. |

At most one `submitted` or `returned` record with answer text exists per group/question/round. A recall removes that attempt from ranking, teacher current-answer details, teacher submitted-group count and answer-rate numerator. A resubmission creates a new receive time and snapshot. A returned attempt remains visible to the teacher as returned and still counts as answered, but cannot be resubmitted by that group.

## Ranking and successful answer

For each question, rank non-recalled attempts by:

1. `successfulCountSnapshot`, ascending;
2. `receivedAt`, ascending;
3. `groupCode`, ascending, when the receive timestamp is exactly equal.

Order all non-recalled attempts by the criteria above; a returned attempt remains in the teacher's detail list with its rank and returned status, but is skipped when selecting the winner. The first `submitted` attempt is the current successful answer. A teacher return removes that attempt from the eligible winner set; the next ranked `submitted` attempt is promoted immediately. Returning a non-winning attempt does not change the winner. Recalled attempts disappear from the current ranking. The order of prior attempts is not retroactively recalculated after another question changes a group's success count.

Settle timestamp buckets in increasing receive time. In an equal-time bucket, settle valid teacher pause/end before student batches. Only successful controls close admission. Order the student batches by group code ascending, then receive sequence. Dispatch automatic expiry after all candidates at its cutoff tick are settled. For a multi-answer batch, process question entries in round `questionNumbers` order. For each entry, take the group's success-count snapshot before evaluating that entry, rank the answer, update the winner, and then process the next entry. This is necessary for the next answer in the same batch to observe the preceding question's result.

## ActivitySummary

Derived for the current activity from its question snapshots, rounds, current non-recalled submissions and current winners.

- Per-question count: distinct groups with a non-recalled submission, including a returned submission.
- Per-question rate: that count divided by all configured student groups.
- Overall rate: non-recalled group/question pairs across questions that have been selected in at least one round divided by `(distinct selected questions × configured student groups)`.
- Recalled attempts do not count. Returned attempts do count. Questions never selected are absent from the rate denominator. No qualifying submission yields `0%`.
- Teacher DTO may include counts, current submissions, ranks and rates. The student view is a separate server-side projection by phase. Preparation contains only the waiting state and phase metadata. Rushing or paused contains selected questions, shared clock/admission state and only the authenticated group's own answers and submission statuses. The ended phases contain read-only question winners (answer and group), including winners from another group. They omit submission records, receipt times, own submission status, counts, rates and ranks.

## StudentDraft (browser tab only)

| Field | Type | Rules |
|---|---|---|
| `pageId` | locked 001 page UUID | Must match the original page after Web Lock acquisition. |
| `activityId` | opaque string | Must match current activity. |
| `roundId` | opaque string | Must match a round still rushing or paused. |
| `answersByQuestion` | map of question number to text | Unsaved, local-only draft; never sent to API until the student submits it. |

Store only in that page's `sessionStorage`. Restore only after the current session, page identity, activity and round have been revalidated. Clear on logout/session invalidation, page ID rotation, activity change, or round end. Do not share it across tabs/devices/re-login. Drafts are not part of the encrypted server aggregate.

## State transitions

| Current state | Action/event | Next state | Required effect |
|---|---|---|---|
| No current activity | Successful note import confirmation | `preparing` | Atomically save note, archive prior final activity, create activity and publish change. |
| `preparing` | Teacher starts valid round | `rushing` | Mark selected questions used and persist start time, deadline and first checkpoint. |
| `rushing` | Teacher pauses | `paused` | Capture remaining time, persist, disable submit/recall. |
| `paused` | Teacher continues | `rushing` | Set a new deadline from saved remaining time and persist. |
| `rushing` | Deadline or teacher ends round | `round-ended` | Settle all earlier accepted batches, stop later submit/recall, preserve results. |
| `round-ended` | Teacher returns to preparation | `preparing` | Preserve completed round and used question set. |
| `preparing` | Teacher ends activity | `finished` | Persist terminal activity state and release 002's activity-use guard. |
| `round-ended` or `finished` | Teacher returns an allowed answer | Same phase | Lock the group/question answer, promote next valid rank, recompute rates, broadcast. |
| Any non-final activity | New confirmed import | New activity in `preparing` | Only when the use guard allows replacement; archive prior final activity and commit with new note. |
| Process startup | Stored running round | `paused` | Restore last checkpoint without subtracting downtime; persist recovery before serving. |

