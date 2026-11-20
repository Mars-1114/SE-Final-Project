# Research: 003 - 搶答活動

## 1. Reuse the existing classroom stack and session boundary

**Decision**: Keep the existing TypeScript client/server monorepo, React/Vite client, Express API, shared TypeScript contracts, and single Node process. Reuse the page-bound 001 session validation for teacher and student requests. Add a separate activity event stream; do not reuse the authentication event stream for business data.

**Rationale**: 001 already defines the local runtime, page identity, Web Lock, role/group identity, and HttpOnly-cookie selection. `src/server/auth/auth-routes.ts` uses SSE exclusively for session replacement/expiry, and `src/client/App.tsx` opens it after page identity and session restoration. A separate business stream keeps revocation behavior independent while allowing each activity response to be shaped for the teacher or authenticated student group.

**Alternatives considered**:

- A second identity/session mechanism would duplicate 001 and could let callers choose their own role or group.
- Adding activity payloads to the authentication SSE stream would mix business state with session revocation and risk exposing teacher-only details to every connected page.
- Polling can recover state, but is not selected as the primary path because the specification requires phase and result changes to reach all active pages within one second. SSE is already an established one-way update pattern in this repository; protected API calls remain the only source of detailed state.

## 2. Store current notes and activity records in one encrypted aggregate

**Decision**: Evolve the encrypted store used by 002 into a versioned classroom-state envelope at the existing `data/guided-notes.enc` path. The decrypted state contains the current Guided Notes, current activity ID, and encrypted activity records (current and archived). Reuse `GUIDED_NOTES_ENCRYPTION_KEY`, AES-256-GCM, random IVs, synced unique temporary files, atomic replacement, and fail-closed behavior. Add a backward-compatible reader for the current version-1 notes-only payload; its first successful write emits version 2 with an empty activity archive.

Creating an activity on successful Guided Notes confirmation, finalizing the active-use guard, and retaining the previous activity must be one serialized state write. The same shared mutation coordinator guards note edits/deletion/reimport and activity start/finalization. A failed write leaves the old note and activity untouched. Each activity keeps the question snapshot needed to retain its answers after a later import; there is no API for browsing archived activities.

**Rationale**: 002 deliberately exposes an activity-use guard and requires activity lifecycle changes to share its mutation coordinator. The current `EncryptedGuidedNotesStore` already provides atomic single-file persistence, while `GuidedNotesService` provides single-process serialized mutations. Putting both current note and activity lifecycle in that same encrypted commit avoids a successful import without its required preparation activity and avoids a two-file rollback protocol. The existing scale is one teacher and a small fixed roster, so rewriting one local encrypted aggregate is proportionate.

**Alternatives considered**:

- A separate `data/buzzer-activity.enc` store plus the notes store would make the two writes non-atomic. A prepare/commit journal, recovery protocol, or compensation write would add another persistence state machine and failure cases.
- A new database or distributed store does not fit the single-process, local MVP.
- A new activity encryption key would increase secret setup and rotation without a separate trust boundary; reusing the existing encrypted classroom key protects the same local data store without adding a secret.
- Deleting prior activity records when a new sheet is imported violates the clarified retention requirement.

**Operational boundary**: The runtime continues to require the same valid 32-byte encryption key. Missing, invalid, or mismatched key and malformed/tampered envelope fail closed and preserve the file. Archived answers remain encrypted and are not returned by the current-activity API.

## 3. Serialize accepted operations and settle each answer batch atomically

**Decision**: Extend the 002 mutation coordinator into the shared classroom operation coordinator. At protected activity ingress, reserve a monotonic timestamp and sequence for the complete request before asynchronous work. Seal the timestamp only after the clock advances and outstanding reservations for that tick resolve. Process valid, successfully saved teacher pause/end before equal-time submissions. Order equal-time student batches by authenticated group code and use receive sequence within the same group. The inclusive deadline closes the round only after its cutoff bucket settles. Pending expiry carries the phase revision and active deadline so it cannot close a newer running segment or use a cutoff superseded by a storage hold. A batch admitted at or before the deadline commits every eligible answer even if processing finishes after it.

Reject malformed requests before mutation. After admission, check each valid item against current submission state. An already-submitted or returned answer gets its own reason without disqualifying other eligible items. Process eligible items in the selected-question display order and update the winner before calculating the next snapshot. Persist those items and the complete receipt in one write. All-conflict requests do not write. Replay a committed receipt by operation ID and normalized payload.

**Rationale**: The clarification decisions in the spec define batch receive-time semantics, displayed-order processing, teacher tie priority, and preservation of a whole accepted batch across timeout or phase-change processing. A regular FIFO queue is insufficient if it receives operations only after asynchronous work or lets the timer snapshot past an earlier accepted batch; capture ordering before queue waits and make the timeout wait for the accepted prefix. Store an opaque `phaseRevision` distinct from the public view revision. Advancing a submission view must not invalidate a queued teacher command. Guard lifecycle commands against activity, round and phase generation to reject commands from a prior pause/continue cycle. The single Node process needs one in-process serialized coordinator.

**Alternatives considered**:

- Rejecting a well-formed batch for one stale answer would also drop independent answers that still meet FR-011. Per-answer writes would expose partial durable state if a later write failed.
- Client timestamps are untrusted and can disagree across devices; use server receipt time.
- Sorting only by group or by submission time before success count would contradict the clarified ranking order.
- A distributed queue is unnecessary for the single-process localhost target and would introduce cross-process coordination outside the MVP.

## 4. Checkpoint the shared countdown and recover into a paused state

**Decision**: Keep the authoritative deadline in the single server process. Attempt encrypted checkpoints every four seconds and save at phase changes. Grant at most 5,000 ms of countdown progress from the last committed sample, including while later writes are delayed or fail. At a positive floor, temporarily block new round mutations and hold time, increasing the budget only from a successfully committed sample. Continue from the held value after that commit. After restart, recover running rounds to paused at the committed sample, exclude downtime and retain accepted submissions. Already paused rounds recover exactly.

**Rationale**: The specification requires restart recovery, no downtime deduction, and no more than five seconds of difference from the remaining time at interruption. With the saved value `D`, the live value stays between `max(0, D - 5000)` and `D`. Recovering to `D` therefore adds at most five seconds even if the process stops during a stalled write. A fixed checkpoint interval by itself cannot guarantee completion before the recovery limit. A delayed successful write extends the bound from the sampled value, so the browser never goes backward or consumes time while held.

**Alternatives considered**:

- Restoring an old running deadline and subtracting wall-clock downtime violates the explicit pause-on-restart decision.
- Saving only at round start, pause, and answer submissions cannot guarantee the five-second checkpoint bound during a long idle round.
- An in-memory-only activity state would lose accepted answers and round progress on service restart.

## 5. Keep draft answers tab-scoped and submitted answers server-owned

**Decision**: Persist unsubmitted drafts only in `sessionStorage`, namespaced by locked 001 page ID, activity ID, and round ID. Restore them only after the page reacquires its page-ID Web Lock, 001 restores the same valid identity, and the activity API confirms that same round is still rushing or paused. Clear the draft when identity/page binding changes, on logout/session invalidation, on round end, or when the activity changes. Never send or log drafts. Committed submissions, by contrast, belong in the encrypted server aggregate and are recovered for the authorized group after re-login.

**Rationale**: 001 uses `sessionStorage` and Web Locks to isolate one page's identity; 003 clarification allows a refresh in that same page to restore drafts but forbids inheritance by another page, device, or login. Server persistence for drafts would violate that scope and increase exposure of unsent personal content.

**Alternatives considered**:

- `localStorage` is shared across same-origin tabs and could reveal a draft to a copied or other group page.
- Server persistence would make drafts available to other devices/pages and persist text the group has not submitted.
- Memory-only drafts do not meet same-page refresh recovery.

## 6. Deliver view-scoped state over a separate SSE stream

**Decision**: Add authenticated activity read and SSE routes. Activity SSE messages contain only an activity ID and revision/change hint; on each event the page fetches the current view through a protected endpoint. The teacher snapshot may include all group submissions, counts, ranks, and rates. The server chooses a student DTO by phase. It sends a waiting state during preparation, only the authenticated group's current answers/status during rushing or pause, and only published question winners (answer and group) during ended phases. A winner may belong to another group. SSE still carries only the activity ID and view revision, including for clock refresh hints. On reconnect, fetch a fresh snapshot before enabling actions. Track one active GET per session. A changed activity/view revision, reconnect or successful local mutation retires the older GET and triggers one coalesced replacement. Same-revision hints set a trailing refresh without canceling a current read. Give the current GET 800 ms through body parsing, then replace immediately if a refresh is pending or retry after 250 ms. Only current-session, non-retired GETs can update the snapshot. Stop timers on session teardown.

**Rationale**: This combines the one-way event pattern in 001 with the role-scoped response discipline in the 001/002 API contracts. Sending a small invalidation event prevents stale group responses from being broadcast to students and keeps the server authoritative after reconnect.

**Alternatives considered**:

- Concurrent view fetches can resolve out of order, and equal opaque revisions do not distinguish clock changes. A fixed 500 ms timeout rejected every valid 600 ms response in G3. An 800 ms current-read deadline accepts that response and leaves up to 200 ms in the one-second budget when a read uses its full allowance. Retiring genuinely superseded reads promptly keeps their timeout out of the new view's latency. Same-revision hints can signal clock changes. Coalescing them into a trailing read lets the active response render even when they repeat. A bounded retry delay limits repeated requests when storage or the API is unavailable.
- Broadcasting complete teacher snapshots on a shared stream would disclose answers and ranking to students.
- Browser-supplied role/group filters cannot establish authorization.
- Opening a separate WebSocket adds a new protocol when all client-to-server actions already use JSON API requests and server-to-client events are one-way.

## 7. Research completion

No technical-context unknowns remain. Repository architecture, encryption, page-bound authorization, event-stream behavior, mutation coordination, and UI test conventions were verified against 001/002 plans, their contracts/data model, and the current source. The two read-only research reviews independently confirmed the persistence-recovery and event/batch boundary decisions above; no external platform or service behavior is needed for this local feature plan.
