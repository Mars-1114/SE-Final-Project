# Tasks: 003 - 搶答活動

**Input**: Design documents under specs/003-buzzer-activity/  
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/buzzer-activity-api.md, quickstart.md

## Phase 1: Setup

- [X] T001 [P] Define request schemas, stable error codes, phase types, and teacher/student role-scoped view DTOs in src/shared/buzzer-activity-contracts.ts
- [X] T002 [P] Create deterministic activity, roster, encrypted-state, and controllable-clock fixtures in tests/unit/server/buzzer-activity-fixtures.ts and tests/integration/buzzer-activity-harness.ts

## Phase 2: Foundational Work

**Purpose**: Establish the shared encrypted classroom state, one serialized mutation boundary, and the existing page-bound session rules required by every story.

- [X] T003 [P] Add version-1 read and version-2 first-write migration coverage, including preservation after failed writes, in tests/unit/server/encrypted-guided-notes-store.test.ts
- [X] T004 Implement versioned classroom aggregate loading, validation, encryption, atomic replacement, and version-1 migration in src/server/guided-notes/encrypted-guided-notes-store.ts
- [X] T005 Compose one ClassroomMutationCoordinator and inject the same coordinator/store into the Guided Notes service and application without nested locks in src/server/classroom-mutation-coordinator.ts, src/server/guided-notes/guided-notes-service.ts, and src/server/app.ts
- [X] T006 [P] Expose a page-bound active session resolver for teacher and student roles while preserving the teacher-only guard in src/server/auth/require-teacher-session.ts

**Checkpoint**: Complete all foundational work before implementing user stories. The legacy Guided Notes payload remains readable and its first successful write upgrades atomically; protected routes can revalidate the exact 001 page and cookie binding.

## Phase 3: User Story 1 - Synchronized Activity Phases (Priority: P1)

**Goal**: A successful Guided Notes import creates a synchronized preparation activity. The teacher can select unused questions, set a valid duration, run/pause/end a round, return to preparation, or finish the activity. Students see only the phase-appropriate shell and selected questions.

**Independent test criteria**: With synthetic Guided Notes, one teacher page, and a student page for every configured group, verify import-to-preparation, unused-question selection, shared timer and phase changes, finalization, recovery after restart, and stale activity rejection through the protected API and UI.

- [X] T007 [P] [US1] Test TC-01, TC-07, TC-E01, and TC-E02 for import-to-preparation, synchronized wait/selected-question views, used versus unused questions, empty selection/snapshot, exhausted questions, stale/mixed selection rejection and unstarted-question cancellation in tests/integration/buzzer-activity-lifecycle.test.ts, tests/unit/server/buzzer-activity-model.test.ts, and tests/unit/client/teacher-buzzer-activity.test.tsx
- [X] T008 [P] [US1] Test TC-02, TC-E03, and TC-E11 with phase controls, duration boundaries, monotonic/checkpoint floors and retry, restart recovery to paused with preserved answer and no downtime deduction, and obsolete expiry rejection after deadline rebasing in tests/unit/server/buzzer-activity-clock.test.ts, tests/unit/server/buzzer-activity-service.test.ts, tests/integration/buzzer-activity-lifecycle.test.ts, tests/integration/buzzer-activity-recovery.test.ts, and tests/integration/buzzer-activity-storage-block.test.ts
- [X] T009 [P] [US1] Test TC-E12 through the actual 003 activity-use guard for rename, reimport, delete-question and delete-note rejection in preparation, rushing, paused and round-ended, with note and activity unchanged. Verify guard release after finalization, failed-import rollback, successful replacement, retained encrypted records, and stale activity rejection in tests/integration/buzzer-activity-import.test.ts
- [X] T010 [US1] Implement activity, question-snapshot, round, and phase-transition validation in src/server/buzzer-activity/activity-model.ts
- [X] T011 [P] [US1] Implement current-activity lifecycle, used-question tracking, and active-use guard behavior in src/server/buzzer-activity/buzzer-activity-service.ts
- [X] T012 [US1] Make successful Guided Notes import atomically save the note, retain a finally ended activity, and create its replacement in preparation in src/server/guided-notes/guided-notes-service.ts
- [X] T013 [P] [US1] Implement the monotonic shared countdown, four-second checkpoint attempts, a 5-second advancement limit from the last committed sample, positive-floor storage block/retry and client clock hints, and startup recovery to paused without subtracting downtime in src/server/buzzer-activity/activity-clock.ts and src/server/app.ts
- [X] T014 [US1] Implement authenticated current-view, start, pause, continue, end-round, finish-activity, and return-to-preparation endpoints with phase, target identity and independent phase-revision validation in src/server/buzzer-activity/buzzer-activity-routes.ts and src/server/app.ts
- [X] T015 [US1] Implement the activity event hub and authenticated SSE endpoint that emits only activity ID and revision hints in src/server/buzzer-activity/activity-event-hub.ts, src/server/buzzer-activity/buzzer-activity-routes.ts, and src/server/app.ts
- [X] T016 [US1] Implement one active GET per authenticated session with supersession/coalescing, reconnect locking, capped countdown, 800 ms total GET deadline, 250 ms retry, retired-result isolation and teardown in tests/unit/client/buzzer-activity-refresh.test.tsx, src/client/api/buzzer-activity-api.ts, src/client/buzzer-activity/activity-events.ts, and src/client/App.tsx
- [X] T017 [US1] Build the teacher preparation, round-control, round-ended, and activity-finished phase views and integrate them with Guided Notes in src/client/components/TeacherBuzzerActivity.tsx and src/client/pages/TeacherPage.tsx
- [X] T018 [US1] Build the student waiting, selected-question, rushing, paused, and phase-transition views without counts or ranks in src/client/components/StudentBuzzerActivity.tsx and src/client/pages/StudentPage.tsx

**Checkpoint**: The activity lifecycle works end to end and every active page refetches an authorized current view after phase or revision changes.

## Phase 4: User Story 2 - Answer Submission and Ranking (Priority: P2)

**Goal**: Students submit one or more answers, see their own submission status, and may recall editable answers when allowed. Teachers see current counts, detailed submissions, remaining-time receipt values and ranks, and may return eligible answers.

**Independent test criteria**: Start a seeded round and verify individual and batch submission, blank omission, validation, lock and recall behavior, idempotent batch results, receive-time ordering, rank tie breaking, teacher return and winner promotion. Confirm student views never reveal counts, ranks, or another group’s data.

- [X] T019 [P] [US2] Test TC-03, TC-E05, TC-E06 and clock endpoint checks: paused/storage-blocked/ended submit and recall rejection, blank/multiline and 1/2,000/2,001-character boundaries, duplicate replay, revoked in-flight session, same-group page conflict, locking/recall, returned/eligible mixed receipts, and malformed whole-request rejection in tests/integration/buzzer-activity-submissions.test.ts, tests/integration/buzzer-activity-storage-block.test.ts, tests/unit/server/buzzer-activity-service.test.ts, and tests/unit/client/buzzer-activity-submissions.test.tsx
- [X] T020 [P] [US2] Test receive-time, group-code, success-count ranking, recall/resubmit, return promotion, inclusive deadline, stale phase command, teacher precedence, failed control, expiry rebasing and same-group order in tests/unit/server/buzzer-activity-operation-coordinator.test.ts, tests/unit/server/buzzer-activity-service.test.ts, and tests/integration/buzzer-activity-submissions.test.ts
- [X] T021 [P] [US2] Test page/activity/round-scoped draft restore, page isolation, clearing on logout/session changes and round end, and server-confirmed answer visibility in tests/unit/client/student-drafts.test.ts and tests/unit/client/buzzer-activity-submissions.test.tsx
- [X] T022 [P] [US2] Implement rank calculation from immutable success-count snapshots, receive time, and group-code tie breaking in src/server/buzzer-activity/activity-ranking.ts
- [X] T023 [US2] Implement ingress timestamp and sequence reservation, equal-time teacher/group-code precedence, inclusive deadline settlement, idempotent per-item receipts and one atomic write for the eligible batch subset in src/server/buzzer-activity/operation-coordinator.ts
- [X] T024 [US2] Implement authenticated submit, recall, submission-detail/count views, and current-round return operations with whole-request validation, question-level conflict receipts and durable acknowledgement in src/server/buzzer-activity/buzzer-activity-service.ts and src/server/buzzer-activity/buzzer-activity-routes.ts
- [X] T025 [P] [US2] Implement page/activity/round-scoped sessionStorage drafts with restore validation and clearing on logout, identity rotation, activity change, or round end in src/client/buzzer-activity/student-drafts.ts
- [X] T026 [P] [US2] Add individual and bulk submission, blank omission, per-question Traditional Chinese conflict feedback, authoritative lock/status refresh, recall, editing, and permitted resubmission in src/client/components/StudentBuzzerActivity.tsx
- [X] T027 [P] [US2] Add per-question submitted-group counts, detailed answers, remaining-time receipt values, rank order, returned status, and teacher return controls in src/client/components/TeacherBuzzerActivity.tsx

**Checkpoint**: A round accepts and persists valid student work with deterministic ordering. Teachers can inspect and return current-round answers; students can only inspect their own submission state.

## Phase 5: User Story 3 - Activity Summary and Read-Only Results (Priority: P3)

**Goal**: Teachers see successful answers, groups, per-question rates, and the overall rate; students see only successful answers and groups. Teachers may return eligible answers in ended rounds or the final summary while the activity remains finished.

**Independent test criteria**: Complete a multi-round activity with synthetic submissions, recalls, and returns; compare all summary numerators and denominators, promoted winners, role-scoped views, and final-state behavior with the persisted current activity.

- [X] T028 [P] [US3] Test answer promotion, no winner after returning the only answer, fixed denominators, one-of-two 50% rates, recalled/returned accounting, zero-answer rates and prior-round return after finalization in tests/unit/server/buzzer-activity-summary.test.ts, tests/unit/server/buzzer-activity-service.test.ts, and tests/integration/buzzer-activity-submissions.test.ts
- [X] T029 [P] [US3] Test role/page-session/old-activity rules, SSE hint payload and sensitive logs, and student wait/live/paused/ended/finished view privacy in tests/integration/buzzer-activity-authorization.test.ts, tests/integration/buzzer-activity-lifecycle.test.ts, and tests/integration/buzzer-activity-submissions.test.ts
- [X] T030 [US3] Implement per-question and overall rates, winner selection, and returned/recalled answer accounting in src/server/buzzer-activity/activity-summary.ts
- [X] T031 [US3] Enforce teacher return eligibility for current rounds and ended rounds, keep the final activity terminal, and reject old activity IDs while retaining encrypted records in src/server/buzzer-activity/buzzer-activity-service.ts
- [X] T032 [US3] Build teacher summary DTOs and server-side phase-specific student projections, including winners-only read-only DTOs for ended rounds and final activities in src/server/buzzer-activity/buzzer-activity-service.ts and src/server/buzzer-activity/buzzer-activity-routes.ts
- [X] T033 [P] [US3] Add teacher activity summary, per-question rates, overall rate, and ended-round return controls in src/client/components/TeacherBuzzerActivity.tsx
- [X] T034 [P] [US3] Add read-only successful answer and group results for round-ended and finished phases in src/client/components/StudentBuzzerActivity.tsx

**Checkpoint**: Ended activities provide a synchronized teacher summary and student winners-only view. Permitted returns promote the next eligible answer and update rates without reopening a finished activity.

## Phase 6: Polish and Cross-Cutting Verification

- [ ] T035 [P] Add viewport coverage for TC-08 and manually verify the overflow portion of TC-E10 at 100% zoom in 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels. Check teacher preparation, question selection, active and paused details, both summary phases, and student waiting, active and paused answering, both result phases, errors, and empty states for zero page-level scrolling and long content fully reachable by mouse and keyboard inside operable regions in tests/unit/client/buzzer-activity-viewport.test.tsx
- [ ] T036 Run and record the planned typecheck, full test suite, build, restart, privacy, SSE reconnect and browser acceptance. For SC-001/SC-006 record action-to-render or deadline-to-render latency for the teacher and each connected student page across phase changes and result promotions. Include one controlled phase change that supersedes a held GET and renders the healthy replacement. Run the separate steady 600 ms response case for G3. Every affected render must be within 1 second. Use the acceptance runbook below, and record commands, outcomes, measurements and any blocked cases in specs/003-buzzer-activity/quickstart.md
- [X] T037 Compare the completed components, classes, import, batch, return, restart, and draft flows with diagrams/buzzer-activity-components.puml, diagrams/buzzer-activity-classes.puml, and diagrams/buzzer-activity-sequence.puml; update the matching PNG renders if implementation boundaries differ

## Acceptance runbook

Use the synthetic roster, a controllable server clock and a fresh encrypted-state fixture from T002 for API and integration cases. Reset the fixture between branches that submit, finalize or delete. The table maps each case in the [specification verification plan](./spec.md#verification-plan-mandatory) to its tasks and minimum assertions. The detailed procedures cover the staged endpoint, refresh, batch and rate checks. Use the [API contract](./contracts/buzzer-activity-api.md) for request shapes and error codes and the [quickstart](./quickstart.md) for the real-browser setup.

| Case | Test task | Steps and pass condition |
| --- | --- | --- |
| TC-01 | T007 | Sign in as the teacher and both student groups. Import a sheet with at least four questions. Confirm preparation for the teacher and waiting only for students. Choose and cancel an unstarted question, then start two other questions. Students see exactly those two. End the round and return to preparation. Only the started questions are unavailable for reuse. |
| TC-02 | T008, T019 | Start a timed round, advance the clock, pause, and advance it again. Use the staged clock and endpoint procedure below to check paused time and action eligibility in US1, then verify rejection on the actual endpoints in US2. Continue and advance to expiry. Confirm the round ends automatically and keeps accepted results. In a separate round exercise early end, return to preparation, and finalization. Verify the finalized activity rejects both starting another round and returning to preparation. |
| TC-03 | T019 | Fill one answer and submit it individually. Fill a second answer, leave a third blank, and submit the batch. Verify only filled valid answers are stored and locked. Inspect the teacher's count, answer, receipt time and status. Recall one answer, verify its text and count are removed from the teacher's current view, then edit and resubmit. Each group sees its own answer/status only. |
| TC-04 | T020 | Compare ranking by fewer current wins at submission, earlier receive time and group code on an exact tie. In the two-question batch fixture, seed G02 with one prior win and an earlier Q2 submission whose snapshot is 1. G01 starts with zero wins and submits Q1 and Q2 in display order. G01 wins Q1, its Q2 snapshot becomes 1, and G02 retains Q2. Return the leader and verify promotion and the returned group's resubmission lock. |
| TC-05 | T028, T029 | End a multi-round activity with ranked, recalled and returned answers. Check per-question wins and rates and the overall rate in the teacher view, with only published winners in student views. In separate round-ended and finished fixtures, return a leader with a runner-up. Teacher and student views show the promotion and the finished activity stays finished. T036 measures the render delay. |
| TC-06 | T016, T029 | Use a valid teacher, two separately authenticated groups, an unauthenticated request and an expired or replaced session. At each phase, check authorized reads and mutations and zero unauthorized writes. Compare each student payload with its phase whitelist. Ended views include an eligible winner from another group, with no raw submission records, own submission statuses, receipt times, ranks, counts or rates. Check that SSE only sends activity ID and view revision, reconnect refetches the authorized view, and logs omit synthetic sentinel answers and secrets. Use the refresh procedure below to test superseded responses, repeated revisions, reconnect and session replacement. |
| TC-07 | T007, T028 | Run multiple rounds with distinct started questions, including one with no submissions. Return to preparation between rounds. Confirm the used set is cumulative, never-started questions are still eligible, and prior results plus the unanswered started question remain accounted for in the overall rate. |
| TC-08 | T035 | At 100% zoom, test 390×844, 768×1024, 1280×720 and 1280×600 CSS pixels. Exercise teacher preparation/selection, active and paused details, round and activity results, plus student waiting, active/paused answering and both result states. Include long content, errors and empty states. The outer document has zero scroll range on both axes. Use the mouse to scroll each internal region to its last item. Repeat using only the keyboard and verify every control can receive focus and be operated. No content is hidden or clipped. |
| TC-E01 | T007 | Test an empty question snapshot with an isolated fixture and a real activity with every question already used. Both preparation views indicate there are no selectable questions, reject an empty round and still allow finishing the activity. |
| TC-E02 | T007 | Submit an empty list, an unknown question, a mixed used/unused selection and a selection made stale before confirmation. For each rejection compare phase, current round and used-question set before and after. The unused question in a rejected request is still available. |
| TC-E03 | T008 | Submit empty, text, fractional, zero, negative, 181 and oversized durations in separate fresh attempts. Expect Traditional Chinese validation and no round or state change. Verify the 1- and 180-minute boundaries both start valid rounds. |
| TC-E04 | T020 | For independent batches, record ingress before, exactly at and after the shared deadline. Delay the first two batches so processing the second answer crosses expiry. Both batches are fully represented in their respective results with one receipt time and remaining-time value per batch. The late request makes no write. Dispatch the expiry callback before an exact-cutoff admission in the still-open timestamp bucket and verify all eligible work settles before closure. Send G02 before G01 at the same timestamp on a fresh two-question fixture and verify G01 wins Q1 and G02 wins Q2. |
| TC-E05 | T019 | Test a blank item in a mixed batch, an all-whitespace batch, a valid multiline answer, and trimmed lengths of 1, 2,000 and 2,001 characters. Verify omission/error handling and correct pass/fail boundaries. Replay a valid submission from a duplicate click and assert one durable outcome. Hold a valid request before its mutation, log out or replace the group's session from another page, then release it and verify no write from the revoked session. Use the mixed batch procedure below to verify question-level conflicts, receipt replay, and rejection with no durable change. |
| TC-E06 | T019 | Attempt unsupported edits, submits or recalls against already submitted, unselected, paused, ended and teacher-returned answers as applicable. Start each branch with a known valid snapshot. Check the applicable validation or phase response and no saved state change in every rejected path. |
| TC-E07 | T020 | With two ranked groups, recall the leader and submit its revised answer later. Confirm its new receipt time and snapshot and that the recalled attempt is absent from ranking. Return the current leader and verify the next eligible answer is promoted and the returned group cannot reenter that question. |
| TC-E08 | T028 | End a round with a single eligible submission for Q1 and a separate unaffected question. Return the only Q1 submission. Q1 shows no winner, the returned submission still counts toward its rate, and results for the other question are unchanged. |
| TC-E09 | T028 | Use two configured groups, Q1 and Q2 started, and Q3 unused. Seed one submitted and one returned response for Q1 and only recalled responses for Q2. Expect Q1 100%, Q2 0%, overall 50% and Q3 excluded. Use the one-of-two rate procedure below to verify the single-question 50% boundary. Repeat with no submissions and all recalled submissions. Both yield 0%. |
| TC-E10 | T020, T035 | Race repeated or concurrent pause, early end, expiry, return and return-to-preparation in applicable phases. Assert one state change and converged views. For pause and early end, check that a valid earlier complete batch survives delayed processing and the teacher control still succeeds with its original phase revision. Check equal-time valid teacher precedence, later submission rejection, an invalid or failed control at the tie, and an old phase revision replayed after pause/continue. Check the layout portion at all four sizes using TC-08. |
| TC-E11 | T008, T019 | In US1, interrupt a running round with a seeded durable answer. Keep the service down longer than the prior remaining time, restart against the same store, and reauthenticate. Confirm paused recovery, retained answer, and a restored value 0–5 seconds above the authoritative value at interruption. With an originally paused round the difference is zero. Repeat with delayed and failed checkpoints. At the positive floor, verify the countdown holds and advertises disabled mutations, then continues from the held value after a successful save. Run the US2 endpoint checks from the staged clock and endpoint procedure below. Check restart before and after the retry commits, and reject the old timeout after deadline rebasing. Only the teacher can resume a recovered paused round. |
| TC-E12 | T009, T029 | Exercise rename, reimport, delete-question and delete-note against the real 003 guard in preparation, rushing, paused and round-ended. Each returns `GUIDED_NOTES_IN_USE` and preserves the note and activity. After finalization, verify guard release, failed-import rollback, and atomic successful replacement. Confirm retained encrypted records, no historical access, and no state change when a stale old-activity operation is sent. |
| TC-E13 | T028 | Finish the first round with a leader and runner-up, then start a second round. While rushing and while paused, reject a return targeting the first round and accept a valid return targeting the second. End the second round, return the earlier leader, and check synchronized promotion and unchanged snapshots on existing submissions. Confirm prior-round return is also available after finalization. |
| TC-E14 | T021 | In rushing and paused phases, enter an unsubmitted draft and refresh the original page with a valid session. It appears only after page, session, activity and round validation. In separate branches, log out and sign in, replace the session, copy the tab, open another device, and end the round. No branch exposes the original draft. Previously confirmed submissions remain available according to the phase's visibility rules. |

### Staged clock and endpoint checks (TC-02, TC-E11)

1. **US1, T008 after T013–T018.** Seed a durable Q1 answer and leave Q2 unanswered. Use the controllable clock to reach teacher pause, recovered pause and a positive storage floor in separate runs. Read the current view as the teacher and the student group. Verify the countdown holds, the confirmed answer remains, and the student view advertises disabled submission and recall capabilities. Check the recovery offsets and deadline rebasing in TC-E11.
2. **US2, T019 after T024.** Reproduce each state from a clean fixture. With a valid student session, POST a valid answer for Q2 and DELETE the existing Q1 submission through the real routes. In teacher pause and recovered pause, expect HTTP 409 with `SUBMISSION_CLOSED`. At the positive storage floor, expect HTTP 503 with `STORAGE_UNAVAILABLE` while the checkpoint is still blocked.
3. Compare the submission records, operation receipts and winners before and after each denied request. They must match. Release the storage fault or let the teacher continue the paused round. Verify Q2 can then be submitted and Q1 recalled through the same routes. Use a fresh fixture for each branch so earlier test writes cannot make a later request ineligible.

### Current-view refresh (TC-06, SC-001, SC-006)

1. **T016.** Establish a valid page session and a known rushing snapshot. Hold a current-view GET response in the test transport. While it is pending, deliver a phase-change hint with a new activity/view pair and repeated hints for that pair in the same turn. Confirm the older GET is retired immediately and one replacement starts.
2. Release the retired pre-pause response. It must never render. During the replacement, deliver repeated hints for its activity/view pair. Resolve the replacement 600 ms after its dispatch with the paused view and check the rendered phase, countdown and controls. Confirm the hints did not cancel it and result in at most one trailing GET, which must apply a changed clock floor or storage-blocked flag when the view revision is unchanged.
3. Disconnect and reconnect SSE with a GET still pending. A superseded response must not enable controls. The first fresh authorized GET that applies after reconnect may restore controls according to the phase. A successful mutation receipt must request a refresh without replacing the view itself.
4. Replace the authenticated page session while an old GET is unresolved. Apply the new session's authorized view first, then release the old response. Repeat with an old-session error. Neither completion may alter the new session, its view or its controls.

#### Hung lookup and retry boundaries (T016)

Run these branches with Vitest fake timers and a controlled GET transport in `tests/unit/client/buzzer-activity-refresh.test.tsx`. Start each branch with an authorized view and a fresh session fixture. Treat the first refresh dispatch as 0 ms. Record each GET dispatch, abort signal, applied view, control state and pending timer. Use `npm run test:run -- tests/unit/client/buzzer-activity-refresh.test.tsx` after T016 is implemented.

| Branch | Steps | Pass condition |
| --- | --- | --- |
| Pending refresh at timeout | Keep the initial GET unresolved even after abort. At 200 ms deliver several hints for the already-known activity/view pair. Inspect at 799 ms and at 800 ms. Resolve the replacement with a valid newer view. | At 799 ms there is still only one GET. At 800 ms the old signal is aborted and exactly one replacement GET starts without waiting for the old transport. The last authorized view remains visible with `正在重新取得搶答狀態，請稍候。` and mutation controls disabled. Only the replacement view clears the message and restores the capabilities it permits. |
| Valid slow response with repeated hints | Begin the latest GET at 0 ms. Deliver several hints for its activity/view pair before releasing its valid body at 600 ms. | The latest response renders at 600 ms without an abort or deadline reset. The hints start at most one trailing GET when it settles. |
| Headers received, body stalled | Return response headers before 800 ms and keep body parsing pending. Queue a same-revision hint and advance to 800 ms. | The deadline runs through body parsing. The initial response does not render and there is exactly one replacement GET. |
| Retry without a pending hint | Hold the initial GET and send no hints. Advance to 800 ms, 1,049 ms and 1,050 ms. In a separate run, hold the second GET too. | At 800 ms the first GET is retired and one retry is scheduled. The second GET starts at 1,050 ms, with none at 1,049 ms. If it hangs, it retires at 1,850 ms and the next GET starts once at 2,100 ms. The client retains its authorized view and disables mutations until recovery. |
| Hint during retry wait | With the retry scheduled for 1,050 ms, send an SSE hint at 900 ms and resolve the resulting GET. Advance beyond 1,050 ms. | The hint starts exactly one GET at 900 ms. The scheduled retry is consumed and does not issue a duplicate GET. |
| Late response or error | Let the replacement apply, then resolve the retired request with an older snapshot. Repeat in a clean branch by rejecting the retired request instead. | Neither completion updates or clears the view, changes session or controls, or schedules another refresh. No timeout recovery path dispatches a POST or DELETE. |
| Session teardown | In separate runs, log out, invalidate the session or unmount during the active GET and during the 250 ms retry wait. Advance timers past both deadlines. | The client cancels request and retry timers and requests transport cancellation if a GET is active. The previous view clears. No retry starts, even if the retired transport later completes. |

### Mixed batch receipts (TC-E05)

1. **T019 after T024.** Seed display order Q1, Q2, Q3 for one open round. For the authenticated group, make Q1 already submitted, Q2 teacher-returned and Q3 eligible. POST all three in reverse display order with a new operation ID and an in-time receipt.
2. Expect HTTP 200 and a `results` array ordered Q1, Q2, Q3. Q1 is rejected with `ANSWER_ALREADY_SUBMITTED`, Q2 is rejected with `ANSWER_RETURNED`, and Q3 is accepted. Rejected entries carry Traditional Chinese messages. The receipt contains no answer text, ranks or full view. Only Q3 receives a new submission or affects ranking. Verify that Q1 and Q2 retain their original records and that Q3 and the complete receipt share one durable commit.
3. Retry the identical request with the same ID. Verify the receipt matches and submissions and rankings are unchanged. Reuse that committed ID with different normalized content and expect `IDEMPOTENCY_CONFLICT` with no write.
4. Reset the fixture. Send only Q2 and Q1 in that request order. Expect HTTP 409 with both per-question reasons in display order and `ANSWER_ALREADY_SUBMITTED` as the top-level code. Verify there is no durable operation receipt or answer change. In another clean run, send Q3 with an overlong included answer for Q1. Expect HTTP 400 with `INVALID_ANSWER`, no durable receipt and no Q3 write.

### One-of-two answer rate (TC-E09, SC-005)

1. **T028 after T030–T032.** Configure two student groups, start only Q1 and keep Q2 unused. Submit exactly one valid Q1 answer as the first group. Leave the second group unanswered and end the round.
2. In the teacher summary, verify Q1 has one qualifying group, a denominator of two and a 50% rate. Verify the overall numerator is one and denominator is one started question × two groups, so the overall rate is also 50%. Q2 must not affect either calculation.

### Story and release gates

1. **US1** — With synthetic Guided Notes and authenticated teacher/student pages, pass T007–T009 and the T016 refresh checks. Use seeded answers for the clock and recovery checks. Verify guarded imports, lifecycle, recovery and action capabilities.
2. **US2** — Start with a seeded valid round. Pass T019–T021 after T024 provides the real submission and recall endpoints. Verify the endpoint portions of TC-02 and TC-E11 and confirm the US1 checks still pass.
3. **US3** — Start with a seeded multi-round activity. Pass T028–T029 and verify the end-to-end results and role views.
4. **Cross-cutting** — Complete the T035 viewport checks. From the repo root, run `npm run typecheck`, `npm run test:run` and `npm run build`. For T036, apply [quickstart scenario 11](./quickstart.md#end-to-end-acceptance-scenarios). Record the elapsed time for each affected teacher/student page from the teacher action or scheduled deadline to the first correct render. The maximum for each phase/result change must be at most 1,000 ms. For the controlled recovery check, hold one connected page's GET before a phase-change hint. Confirm the new revision immediately retires it, then allow the healthy replacement. Record each page's first correct render from the same teacher action. For G3, follow the steady 600 ms response case in quickstart scenario 11. Apply the delay to every current-view GET on one affected page, including retries. Record each dispatch, abort and retry time and each page's first correct render from the original action. Record a failure if any page misses 1,000 ms. Verify current 600 ms responses render even with repeated same-revision hints. Run a separate branch where a genuinely newer hint replaces a held older GET. Distinguish a properly retired old response from an unexpectedly aborted current response. Use the T016 fake-clock cases for a transport that stays stalled across repeated attempts. Record the command, outcome, testcase, viewport or timing values when applicable, and the reason for any unrun case in `specs/003-buzzer-activity/quickstart.md`. Complete T037 by comparing the finished product to all three PlantUML sources and their PNGs.

## Dependencies & Execution Order

- Setup tasks T001–T002 can run in parallel.
- Foundational work follows setup. T003 and T006 can run in parallel; T004 depends on T003; T005 depends on T004 and T001–T002. Complete T003–T006 before any story implementation.
- User Story 1 depends on the foundational checkpoint. T007–T009 can be authored in parallel against the shared fixtures; T010 depends on T001; T011 and T013 depend on T010 and the foundational store/coordinator and can proceed in parallel; T012 depends on T011; T014 depends on T011–T013; T015 depends on T014. T016 depends on T014–T015; T017–T018 depend on T016.
- User Story 2 depends on User Story 1. Author T019–T021 in parallel against seeded current-round fixtures. T022 and T025 can proceed in parallel after User Story 1; T023 depends on T022; T024 depends on T022–T023. Run T019 endpoint checks after T024 and UI checks after T026. Run T020 against the coordinator and routes after T023–T024 and T021 against draft storage after T025. T026 depends on T024–T025. T027 depends on T024.
- User Story 3 depends on User Story 2. Author T028–T029 in parallel after the User Story 2 checkpoint. T031 follows T030 and the earlier submission service. T032 depends on T030–T031. Run T028–T029 against the completed summary and views. T033–T034 depend on T032 and can proceed in parallel.
- Polish tasks follow all story checkpoints. T035 requires T017–T018 and T026–T034; T036 records results after T035; T037 is the final implementation-to-diagram consistency check and requires the implementation to be complete.

### Parallel Execution Examples

**User Story 1**

- Workstream A: T007 lifecycle/import test coverage.
- Workstream B: T008 timer/restart test coverage.
- Workstream C: T009 import replacement and stale activity test coverage.
- After T010, current-activity logic (T011) and clock/recovery work (T013) can proceed in parallel against the model and shared store contracts. Add atomic import integration (T012) after T011, then add the event route after the phase routes in T014 are in place.

**User Story 2**

- Workstream A: T019 submission/recall and input edge-case tests.
- Workstream B: T020 ranking, deadline, and phase-race tests.
- Workstream C: T021 local draft isolation tests.
- After User Story 1, implement ranking (T022) and browser draft storage (T025) in separate files in parallel; implement operation ordering (T023) after ranking. The student and teacher components (T026–T027) can then be updated independently.

**User Story 3**

- Workstream A: T028 result, rate, and prior-round return tests.
- Workstream B: T029 authorization, data-isolation, and privacy tests.
- After the tests, build summary calculations (T030), then apply return restrictions (T031) and integrate role-filtered views (T032). Update the student and teacher result components (T033–T034) in parallel.

## Implementation Strategy

- **Suggested usable MVP**: Deliver User Story 1 and User Story 2 together. User Story 1 provides synchronized phases and timer controls; User Story 2 makes the activity usable for answering, ranking, and teacher review. User Story 3 adds the summary and read-only close-out experience after the core round flow is stable.
- **Incremental delivery**: Complete setup and foundational work first, then finish and verify each story before starting the next. Keep each story operable with the preceding implementation and preserve the encrypted import/mutation boundary throughout.
- **Independent validation**: Use the synthetic roster and controllable clock from T002. Map automated cases to TC-01–TC-07 and TC-E01–TC-E14; use TC-08 and the quickstart browser procedure to check all four viewports, operable internal overflow, and lack of page-level scrolling.

