# Quickstart: 003 - 搶答活動

This guide describes planned end-to-end verification for the implementation. It follows [spec.md](./spec.md), [plan.md](./plan.md), [data-model.md](./data-model.md), and [contracts/buzzer-activity-api.md](./contracts/buzzer-activity-api.md). This planning task does not run product tests.

## Prerequisites

- Node.js 24.7 or newer and npm, as required by [README.md](../../README.md).
- Existing `.env.local` with the current demo password, Google Sheets API key, and `GUIDED_NOTES_ENCRYPTION_KEY` set privately. Reuse the existing 002 encryption key; this feature adds no key. Never paste a key, password, answer, or full source URL into a command, issue, log, or report.
- Existing demo account data seeded once via `npm run seed:demo`, if `data/accounts.json` is not already present. Do not run the seeder over an existing roster.
- A valid public-read Guided Notes sheet with at least three questions, imported through the existing 002 teacher flow. Use synthetic answers during acceptance.
- A current browser that supports the Web Locks API and can open separate pages for the teacher and one student login per configured group.

## Start the local app

From the repository root, use two terminals:

```text
npm run api:dev
```

```text
npm run dev
```

Open `http://localhost:5173`. Authenticate with the existing teacher and student demo identities. Import Guided Notes as the teacher; successful confirmation must place all pages in preparation automatically.

## Automated verification commands

Run these after implementing the listed unit and integration cases:

```text
npm run typecheck
npm run test:run
npm run build
```

Record the exact command, result, and any failure in the implementation report. Unit tests use a controllable server clock and synthetic group answers; no public sheet, real student response, or production credential is needed for those tests.

## End-to-end acceptance scenarios

1. **Import and synchronized preparation** — With one teacher and one student page per existing group open, import a three-question synthetic sheet. Confirm the teacher sees available questions and students see only the wait state. Start a round with one unused question and a valid duration. Confirm all pages show rushing and the student page displays only that question. After that round ends and the teacher returns to preparation, submit a selection containing both the used and an unused question. Confirm the whole request is rejected and the phase and used-question set stay unchanged.
2. **Rank and batch ordering** — Give G02 a previous successful answer, then have G01 submit a multi-question batch. Confirm the batch shares one server receive time and remaining-time value; entries process in display order, with the first result affecting the next success-count snapshot. Confirm ranks use success count, receive time, then group code. In a fresh two-question round, give G02 the earlier ingress sequence and G01 the same receive timestamp. Submit both questions from each group. Verify G01 is processed before G02 and wins the first question, while G02 wins the second. Student pages show no count or rank.
3. **Recall and teacher return** — Submit one answer, recall it, edit, and resubmit. Confirm the recalled text leaves the current teacher list/count and rate numerator. Return a successful answer in a round-end view and confirm the next eligible rank is promoted. Confirm a returned group cannot submit that question again. In the submission integration test, send a valid batch containing an already-submitted question, a returned question and an eligible question. Confirm a mixed receipt and that only the eligible answer persists. An identical retry returns the saved receipt. An all-conflict batch or a request with a malformed item leaves durable state unchanged.
4. **Deadline and phase race** — In a deterministic-clock API test, enqueue a valid batch before the deadline and delay its persistence until after the timer event. Confirm the complete batch is committed before round closure. Submit exactly at and after the deadline. Race submission with teacher pause/end at equal and unequal receive times. Verify earlier accepted work commits fully and advances the view revision, yet the teacher's command with the original phase revision succeeds. A valid teacher action takes priority at an exact tie and later submissions are rejected. Repeat with an invalid or stale teacher command at the tie and verify the valid batch can proceed. Pause and continue, then replay the old command and verify it is rejected. For an exact-cutoff batch, let the timeout callback arrive first while the cutoff tick is still open and confirm the batch appears in the closed round's results.
5. **Round end and final activity end** — End a round and return to preparation; confirm used questions stay unavailable and all earlier results remain. From preparation, finalize the activity; confirm no new round or return-to-preparation action is available, while the teacher can still return an answer and students remain read-only. With an isolated two-group fixture and exactly one started question, have only one group submit. Verify both the question rate and the overall rate are 50%.
6. **Activity replacement, migration and retained history** — In an isolated storage fixture, load a version-1 notes-only envelope and confirm the note remains readable; after the next successful write, confirm a version-2 envelope preserves it. While a real 003 activity is in preparation, rushing, paused and round-ended, attempt valid rename, reimport, delete-question and delete-note writes through 002. Each request must report `GUIDED_NOTES_IN_USE` and preserve the current note and activity. With isolated fixtures, verify each write is allowed after finalization and preserves the completed activity record. Then import a new Guided Notes sheet into a finalized activity fixture. Confirm the note and new preparation activity commit together, the new activity is the only one available through the UI/API, and a request referencing the old activity is rejected. Confirm the prior encrypted activity record remains retained.
7. **Restart recovery** — Using an isolated temporary data directory, start a round and persist a submission, interrupt the service while it is running, then restart. Confirm the running round recovers paused with the last checkpoint, no downtime is deducted, and the recovered value is no more than five seconds above the value at interruption. Repeat with an already paused round and confirm the remaining value is exact. In controllable-clock tests, delay a checkpoint write past five seconds and inject consecutive failures. Verify the server and browser projections stop at the positive floor, new round mutations are rejected, eligible answers already committed are retained, and remaining time stays within the restart bound. Restart once before a retry commits and once after a delayed successful commit. On live recovery verify the clock resumes from the held value, and a callback for the old deadline cannot close the rebased round. Reauthenticate through 001 and check the paused or storage-blocked capabilities and preserved seeded answer in US1. After US2 installs the submission and recall endpoints, verify both reject writes under the corresponding paused or blocked state. Then have the teacher continue.
8. **Draft isolation** — Type an unsubmitted draft and refresh the same still-authenticated page while its round is rushing or paused; confirm the draft returns only after the same page, identity, activity and round validate. Repeat after logout, session replacement, page-ID rotation/copy, new login, different device, and round end; the draft must not appear. Confirm submitted answers are restored from the server activity state.
9. **Access and privacy** — Compare the student API payload with the allowed fields at every phase. In preparation expect only the wait state and phase metadata. In rushing or pause expect selected questions, the clock and the student's own answer/status only. In both ended phases seed a winner from another group and verify only each question's winning answer and group are returned, with no raw submissions, own submission statuses, receipt times, counts, rates or ranks. Verify students cannot access teacher-only data by route or SSE event. Confirm SSE carries only activity ID/revision and that reconnect fetches a new role-scoped view. Hold an old GET and deliver a changed-revision hint. Verify it starts one immediate replacement and ignores the held response. Send repeated hints with the replacement's revision and confirm they only schedule one trailing read without preventing the replacement from rendering. Replace the session while an old request is pending and verify late results and errors cannot change the new session. Verify controls unlock only after a fresh reconnect view applies. In T016, hold a GET past the 800 ms deadline without resolving it. Confirm pending same-revision hints trigger one immediate replacement, a run without hints retries after 250 ms, and timed-out responses cannot overwrite the recovered state. Confirm leaving the page session cancels pending retries. Review logs with synthetic sentinel answers and confirm the sentinel, credentials and drafts do not appear. Inspect stored data only through test code; do not print decrypted state.
10. **Viewport and overflow** — At 100% zoom, verify teacher preparation/question selection, long teacher answer detail and end summary, student wait/answer/end views, long answers and all validation states at 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels. The outer page must not scroll; overflow must remain reachable with mouse and keyboard in internal regions without hiding or clipping content.

11. **Measure synchronization (SC-001, SC-006)** — Open an authenticated teacher page and an authenticated student page for every configured group with SSE connected. Use one monotonic stopwatch in a browser harness. For teacher-triggered import confirmation, start, pause, continue, early end, return to preparation, finalization and answer return, start timing when the harness invokes the teacher control. For automatic end, start at the server's expected deadline on the same test clock. Record the first correct rendered phase or updated permitted result on every affected page, including the teacher and each student. Keep individual elapsed times and the maximum. The case passes only when all affected pages render the expected change within 1,000 ms. Use a seeded eligible runner-up to verify promotion after return and record the timing for each page.

   **Steady slow response (G3).** Start from a synchronized authorized view with SSE connected. In the browser test harness, make each current-view GET made by one affected student page eligible to complete with its valid response body at 600 ms after dispatch. Apply the same delay to every retry. Leave SSE, teacher actions and the other pages unmodified. Trigger a teacher phase change and start the shared stopwatch. Record GET dispatch, scheduled response, abort and retry times on the affected page, plus the first correct render on every page. Assess the 1,000 ms deadline from the original teacher action. Mark the case failed if any page still shows the old phase at the deadline or first renders the new phase later. Verify the current 600 ms response is applied within its 800 ms deadline. Repeat with same-revision hints delivered during that GET to check that they do not cancel it. In a separate run, hold an older GET before the action and verify the new revision replaces it immediately. Record `no correct render` when no render was observed and remove the injected delay before the next case.

## Traceability to specification

| Verification | Coverage |
|---|---|
| Import, selection and phase sync | TC-01; TC-E01–TC-E03; TC-E12; SC-001, SC-006 measured in scenario 11 |
| Timer, pause, deadline, restart and idempotent batch behavior | TC-02, TC-04; TC-E04, TC-E10–TC-E11 |
| Student submit/recall, visibility and teacher detail | TC-03; TC-E05–TC-E07, TC-E14 |
| Ranking, teacher return, promotion and activity summary/rates | TC-04–TC-05; TC-E07–TC-E09, TC-E13 |
| Role/session restrictions, retention and drafts | TC-06–TC-07; TC-E05, TC-E11–TC-E14 |
| Target viewport and operable overflow | TC-08; TC-E10 |

## Implementation verification log — 2026-11-20

- `npm run typecheck` — PASS. Both client and server TypeScript projects completed without errors.
- `npm run test:run` — PASS on final run: 34 test files and 224 tests passed. The suite includes unit, UI, encrypted-store, route, restart, storage-floor, authorization, and SSE tests.
- `npm run build` — PASS. Vite produced the production client bundle after the server TypeScript build check.
- Two full-suite runs with unbounded worker fan-out intermittently starved local HTTP integration tests (a submission 503 and a Guided Notes response without its expected payload). The submission fixture now uses a controllable clock, and Vitest is capped at four concurrent workers in `vitest.config.ts`. The final full suite passed after these changes.
- Automated viewport structure checks in `tests/unit/client/buzzer-activity-viewport.test.tsx` pass for focusable internal scroll regions and long content across teacher/student phase views. Partial synthetic-browser checks were completed: teacher outer scrolling was measured at all four requested viewport sizes, while corrected student sizing and student keyboard/mouse overflow remain unverified after the browser stopped responding during reload (see the log below).
- Browser-based SC-001/SC-006 action-to-render measurements and the G3 steady 600 ms multi-page case remain unmeasured. The automated refresh controller tests verify supersession, 800 ms retirement, 250 ms retry, repeated-hint coalescing and reconnect/session teardown, but they do not establish the one-second rendered-page target. Run scenario 11 in a controllable browser harness before treating those latency acceptance criteria as passed.
- Diagram review: the three PlantUML sources and existing PNG renders match the implemented module boundaries for the encrypted classroom aggregate, shared mutation coordinator, activity clock/event hub, page-scoped drafts, answer ordering, result returns and restart recovery. No diagram render update was needed.

## Remaining-task verification log — 2026-11-22

- `npm run typecheck` — PASS after the remaining server and client changes.
- `npm run test:run -- tests/unit/server/buzzer-activity-clock.test.ts tests/unit/server/buzzer-activity-operation-coordinator.test.ts tests/unit/server/buzzer-activity-ranking.test.ts tests/unit/client/teacher-buzzer-activity.test.tsx tests/unit/client/buzzer-activity-submissions.test.tsx` — PASS, 5 files and 33 tests. Covers delayed checkpoint completion and zero-floor expiry, later-turn cutoff admissions and teacher precedence, same-millisecond ranking order, and focus/draft stability during recovery.
- `npm run test:run -- tests/unit/server/buzzer-activity-model.test.ts` — PASS, 1 file and 16 tests, including backward compatibility for stored submissions without `receiveOrder`.
- `npm run test:run -- tests/unit/client/viewport-layout.test.tsx tests/unit/client/buzzer-activity-viewport.test.tsx` — PASS, 2 files and 13 tests after the authenticated shell and student-card height constraints were added.
- `npm run test:run -- tests/integration/buzzer-activity-submissions.test.ts` — PASS, 1 file and 6 tests. Includes idempotent replay while the round is current and rejection without a write after another round becomes current.
- The first default `npm run test:run` after expiry was bound to the active deadline exposed one existing unit test calling the private expiry method without its deadline argument. The method now resolves the current deadline for that internal test path while production expiry callbacks pass their captured deadline.
- `npm run test:run -- --maxWorkers=1` — PASS, 34 files and 243 tests. Includes restart, privacy, storage failure, SSE, current-view refresh, race, viewport-structure and submission coverage.
- `npm run build` — PASS. The server TypeScript check and Vite production build completed.
- Full real-browser TC-08/TC-E10 visual overflow checks (T035/T044) and SC-001/SC-006/G3 rendered-page timing checks (T036/T043) were not completed. A temporary synthetic browser setup was used for partial viewport checks below; automated viewport-structure and refresh-controller tests still do not measure one-second cross-page render latency. Keep these tasks open until scenario 11 and all four viewports are exercised across teacher and student phases.

### Synthetic browser viewport attempt

- Used an isolated API store, temporary demo accounts and a 20-question synthetic note in the in-app browser; temporary files and encrypted test data were removed afterward.
- After constraining the authenticated teacher layout, measured document and workspace scroll ranges of 0×0 at 390×844, 768×1024, 1280×720 and 1280×600. At 1280×720 the teacher question navigator had 1,107 px of internal vertical overflow; eight PageDown presses reached its end, and a mouse wheel action returned it to the top. The three teacher panels were visible in the 1280×720 screenshot.
- The first student measurement exposed outer workspace scroll ranges of 271 px at 390×844, 79 px at 768×1024, 391 px at 1280×720, and 511 px at 1280×600. Added full-height constraints to the authenticated student shell and card so the answer list can use its internal scroll region. The browser tab stopped responding during reload after this correction, so the corrected student dimensions and the student keyboard/mouse overflow checks remain unverified.
- Repeated the attempt in a fresh isolated synthetic account/store with a newly started API and Vite server. The in-app browser timed out opening the local app through both loopback and host-network routes, so no post-correction student render or cross-page timing was observed. Stopped both servers and removed the temporary fixture directories, encrypted data, script and logs.
- No cross-page latency measurements or G3 delayed-GET browser case were captured. Keep T035/T036/T043/T044 open; automated tests do not substitute for these remaining browser checks.

