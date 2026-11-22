# Tasks: 005 - 搶答結果匯出

**Input**: Design documents from `specs/005-buzzer-results-export/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/buzzer-results-export-api.md`, `quickstart.md`

**Organization**: The two P1 stories share the export foundation. US2 depends on the first-export path and can be verified from a saved US1 export fixture.

**Task format**: `- [ ] TNNN [P] [USn] Action with exact file path`. A `[P]` task can run with the other tasks in its listed group after their shared prerequisites. Paths are relative to the repository root.

## Phase 1: Setup

**Purpose**: Configure the existing application for Google Picker and document local development setup.

- [X] T001 [P] Add empty public OAuth client ID, Picker API key, and Cloud project number settings plus server-only `GOOGLE_OAUTH_CLIENT_SECRET` and `GOOGLE_OAUTH_APP_ORIGIN` settings in `.env.example`. Document origin/API restrictions and keep the secret out of Vite config.
- [X] T002 [P] Document Google Drive, Sheets and Picker API enablement, OAuth Web client and server-only secret, Picker key restrictions, synthetic sheet, and local setup in `README.md`.

---

## Phase 2: Foundational

**Purpose**: Establish persisted export state and shared request/response types before either story is implemented.

- [X] T003 [P] Add encrypted-store v1/v2-to-v3 migration tests, including a pending operation surviving restart and activity replacement with the same source, while notes, activities, rounds, and submissions are preserved, in `tests/unit/server/encrypted-guided-notes-store.test.ts`.
- [X] T004 [P] Define exchange and confirmation DTOs, export/status requests and responses, current `writeSettlement`, recovery reference, error codes, and disjoint `writtenResultCount`, `placeholderCount` (retained and restored), and `unchangedResultCount` summary fields in `src/shared/buzzer-results-export-contracts.ts`.
- [X] T005 Implement v3 validation and v1/v2 migration for original import snapshots, per-activity last-export state and completed operation IDs, and one pending operation per source file across activities in `src/server/guided-notes/encrypted-guided-notes-store.ts` and `src/server/buzzer-activity/activity-model.ts`.

**Checkpoint**: Existing encrypted classroom data remains readable, the new state shape is validated, and shared API types are available.

---

## Phase 3: User Story 1 - 將搶答結果匯出至原學習單 (Priority: P1) 🎯 MVP

**Goal**: Let a teacher export current results from an ended round or finished activity to the original answer cells, while preserving placeholders, unrelated sheet content, and the student-facing view.

**Independent Test**: Import a synthetic sheet with answer markers in multiple worksheets and positions, end rounds, export, and verify winner strings, unchanged placeholders, untouched formatting/non-target cells, and no student-side export data. Refresh the teacher page and verify that an unexpired authorization for the same activity is reused.

### Tests for User Story 1 (REQUIRED)

- [X] T006 [P] [US1] Add service unit tests for stage eligibility, current authoritative winner formatting, empty/no-started results, incomplete mappings, multiline/special-character answers, and leading-zero group codes (TC-01, EC-01, EC-07, EC-08) in `tests/unit/server/buzzer-results-export-service.test.ts`.
- [X] T007 [P] [US1] Test source mapping and moved/missing targets, including a unique moved marker with no original coordinates, preflight conflicts, atomic updates, and `userEnteredValue`-only fields (TC-01, EC-04, EC-06, EC-07) in `tests/unit/server/google-sheets-writer.test.ts` and `tests/integration/buzzer-results-export.test.ts`.
- [X] T008 [P] [US1] Test all-planned, all-old, mixed and unreadable read-back results and independently test whether the original batch can still settle. An old-value read, matching planned values, transport failure, or process restart alone cannot permit a second write; definitive rejection permits a fresh preflight and revalidation (EC-05, EC-09) in `tests/unit/server/buzzer-results-export-recovery.test.ts` and `tests/unit/server/buzzer-results-export-service.test.ts`.
- [X] T009 [P] [US1] Add a first-export integration journey using a synthetic multi-tab source and ended results; assert teacher-only authorization, current revision, untouched non-target cells and student DTO. Test OAuth origin/header checks, one-time attempts, denied edit permission, idempotency, and teacher-only status reads without Google calls (TC-01, TC-03, TC-E05, TC-E09) in `tests/integration/buzzer-results-export.test.ts`.
- [X] T010 [P] [US1] Test GIS code popup, Picker cancel, wrong-file handling, browser token disposal, same-teacher/activity grant reuse, and reauthorization after expiry, revocation or a new activity using the same spreadsheet (TC-03, EC-05) in `tests/unit/client/google-sheets-authorization.test.ts` and `tests/unit/server/google-sheets-authorization.test.ts`.
- [X] T011 [P] [US1] Test phase gating, pre-export pause-editing warning, success/error feedback, repeated-click suppression, keyboard reachability, and focus/input stability during background updates. Test a matching read-back with a pending batch and recovery from the status endpoint (TC-04, TC-E06, TC-E09, TC-E10) in `tests/unit/client/teacher-buzzer-activity.test.tsx`.

### Implementation for User Story 1

- [X] T012 [P] [US1] Capture immutable original source document ID, worksheet, answer-cell address and placeholder for every activity question when creating an activity from Guided Notes in `src/server/buzzer-activity/activity-model.ts` and `src/server/buzzer-activity/buzzer-activity-service.ts`. Serve the source ID through the protected Picker exchange defined in the API contract.
- [X] T013 [P] [US1] Implement GIS code popup and Sheets-only Picker and clear the temporary Picker token on close in `src/client/buzzer-activity/google-sheets-authorization.ts`.
- [X] T014 [P] [US1] Implement a Google Sheets writer that reads spreadsheet/sheet metadata and target values by saved mapping, validates all targets before writing, and submits one `batchUpdate` with `UpdateCells` field masks limited to `userEnteredValue` in `src/server/guided-notes/google-sheets-writer.ts`.
- [X] T015 [P] [US1] Implement single-use code exchange and pending Picker selection, Drive edit capability validation, and short-lived in-memory teacher/activity/source bindings. Clear candidates on cancel and bindings on expiry, revocation, logout or new activity. Use the server-only secret and never retain refresh tokens in `src/server/buzzer-activity/google-sheets-authorization.ts`.
- [X] T016 [US1] Freeze authoritative ended-round results and derive answer or placeholder per question. Recover missing legacy mappings only from saved original import evidence matching both note and source document. Reject the entire batch with affected question numbers when evidence is missing, even if the live sheet has a unique matching marker, in `src/server/buzzer-activity/buzzer-results-export-service.ts`.
- [X] T017 [US1] Persist a per-source pending operation before the batch, release the local classroom mutation coordinator after dispatch, and patch only that operation in the latest encrypted aggregate after response or bounded read-back. Keep same-source writes blocked across activity changes/restarts until definitive upstream settlement; retrying an unresolved operation only reads (EC-05, EC-09) in `src/server/buzzer-activity/buzzer-results-export-service.ts`.
- [X] T018 [US1] Wire teacher-only OAuth exchange, selection confirmation, export and read-only status routes with current page session, exact origin, custom header, no-store responses, validation and stable errors in `src/server/buzzer-activity/buzzer-activity-routes.ts` and `src/server/app.ts`; connect successful teacher logout to grant invalidation through `src/server/auth/auth-routes.ts`.
- [X] T019 [US1] Add typed exchange, selection confirmation, export and read-only status requests, including activity ID, expected revision and operation ID, plus typed read-only retry outcomes in `src/client/api/buzzer-activity-api.ts`.
- [X] T020 [US1] Add the Traditional Chinese export action, pause-editing warning, phase/sync gating, in-place and read-only retry feedback, reuse of active authorization after refresh, and separate counts for written answers and all placeholder questions. Restore and refresh the document write status through the protected read-only endpoint; keep the warning and disable new writes until settlement in `src/client/components/TeacherBuzzerActivity.tsx`.

**Checkpoint**: US1 is independently usable for a first export. TC-01, TC-03, TC-04 and the US1 tests for EC-01 and EC-04–EC-10 pass. US2 adds the recall-during-export integration test.

---

## Phase 4: User Story 2 - 更新先前匯出的結果 (Priority: P1)

**Goal**: After a teacher recalls an answer, let a subsequent export update the same original cell to the current replacement winner or restore the original placeholder when no valid answer remains or the question was deleted.

**Independent Test**: Seed the activity with a confirmed first export, recall the winning answer, export again with and without a replacement, delete a question and re-export, then repeat an unchanged export. Verify one value in the same cell, the retained/restored placeholder count, and no stale answer. Hold one request in flight and verify a recall affects only the next eligible export.

### Tests for User Story 2 (REQUIRED)

- [X] T021 [P] [US2] Test replacement, unchanged answers, restore vs. retain placeholders, and a mixed batch with both placeholder outcomes contributing to one `placeholderCount` (TC-02, EC-01–EC-03) in `tests/unit/server/buzzer-results-export-service.test.ts`.
- [X] T022 [P] [US2] Add an integration journey for first export, recall/replacement, no valid winner, deleted source questions, and unchanged re-export. Assert combined placeholder totals, legacy mapping fail-closed behavior, old-operation expiry and latest-operation replay without Google writes (TC-02, EC-02–EC-04, TC-E09) in `tests/integration/buzzer-results-export.test.ts` and `tests/unit/server/buzzer-results-export-service.test.ts`.
- [X] T023 [P] [US2] Hold a Google batch in flight and recall the winner. Verify the batch keeps its original snapshot, late completion preserves classroom state, and same-source retries/new activities dispatch no overlapping writes. Cover late success, definitive rejection, and unresolved transport after restart (TC-E09) in `tests/unit/server/buzzer-results-export-service.test.ts` and `tests/unit/server/buzzer-results-export-recovery.test.ts`.

### Implementation for User Story 2

- [X] T024 [US2] Use saved per-question export values as the permitted preflight baseline, update only the original cell after a recall, restore the immutable placeholder for no winner/deleted questions, and replay the most recent completed request without writing. Record completed operation IDs atomically with the latest summary, reject older completed IDs before preflight, and return current settlement separately in `src/server/buzzer-activity/buzzer-results-export-service.ts`.
- [X] T025 [US2] Keep the teacher export action available for later ended-stage revisions, refresh the expected activity revision after recall/background updates, and prevent stale or duplicate requests from being submitted in `src/client/components/TeacherBuzzerActivity.tsx` and `src/client/api/buzzer-activity-api.ts`.

**Checkpoint**: US1 and US2 both pass independently from a seeded first-export state; updates replace the old value in place, empty results restore the original placeholder, and the in-flight ordering test passes.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Validate the complete feature against the specification, constitution, quickstart, and architecture diagrams.

- [X] T026 Execute the synthetic Google scenarios for same-activity refresh, new activity with the same spreadsheet, permission failures, retained/restored counts, legacy moved targets and late-response recovery, including matching values while still pending and ordered completed-operation replays. Record actual automated results in `specs/005-buzzer-results-export/quickstart.md`.
- [X] T027 Verify 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels at 100% zoom. Use available space for primary controls and work areas, keep outer scrolling at zero and internal overflow reachable by mouse and keyboard without clipping, and verify background updates preserve active input, its value, focus and page/internal scroll. Record results in `specs/005-buzzer-results-export/quickstart.md`. The only teacher input is `type="number"`, which does not expose a text caret/selection range.
- [X] T028 Review `src/server/buzzer-activity/buzzer-activity-routes.ts`, `src/server/buzzer-activity/google-sheets-authorization.ts`, `src/server/buzzer-activity/activity-event-hub.ts`, `src/shared/buzzer-results-export-contracts.ts` and `src/client/components/StudentBuzzerActivity.tsx` for secret handling, no sensitive logs and no student-side export state. Verify the short-lived Picker token appears only in the protected exchange response.
- [X] T029 Run `npm run typecheck`, `npm run test:run`, and `npm run build`, then record actual outcomes and any blocked cases in `specs/005-buzzer-results-export/quickstart.md`.
- [X] T030 Verify the final implementation against `diagrams/buzzer-results-export-components.puml`, `diagrams/buzzer-results-export-classes.puml` and `diagrams/buzzer-results-export-sequence.puml`, including activity authorization and pending writes. If changes are required, rerender the affected PNGs and rerun any affected validation from `specs/005-buzzer-results-export/quickstart.md`.

## Dependencies & Execution Order

**Story order**: Setup → Foundational → US1 (first export) → US2 (re-export and in-flight ordering) → final validation.

| Phase | Dependencies and parallel work |
| --- | --- |
| Setup | T001 and T002 can run in parallel. |
| Foundational | After Setup, run T003 and T004 in parallel. T005 follows T003. Both migration and shared contracts must be ready for US1. |
| US1 | After Foundational, T006–T011 are parallel test-definition tasks. Then T012 and T013 can proceed concurrently. T014 and T015 can run together after T012; T015 also uses the shared contracts. T016 follows T012/T014; then T017. T018 waits for T017/T015. T019 follows T018; T020 follows T013/T019. |
| US2 | After the US1 checkpoint, T021, T022 and T023 are parallel test-definition tasks. T024 follows these test definitions and the US1 server work; T025 follows T024. All three test tasks must pass before the US2 checkpoint. |
| Final validation | After both story checkpoints, run T026 (configured synthetic Google project), T027, T028, T029 and T030 in that order. |

### Parallel Example: User Story 1

- T007 can specify Sheets writer tests in `tests/unit/server/google-sheets-writer.test.ts` while T010 prepares authorization and Picker tests in `tests/unit/client/google-sheets-authorization.test.ts`.

### Parallel Example: User Story 2

- T021 can prepare re-export and summary tests in `tests/unit/server/buzzer-results-export-reexport.test.ts` while T023 prepares delayed-batch tests in `tests/integration/buzzer-results-export-concurrency.test.ts`.

## Implementation Strategy

1. Complete Setup and Foundational phases so public Google configuration, encrypted state migration, and API types are ready.
2. Use US1 as the first independently verifiable MVP increment: cover first export, authorization, atomic writes, privacy, error recovery, and teacher UI; validate the story independently.
3. Complete US2 for the full specified MVP: seed a confirmed export, then verify replacement, placeholder restoration, and safe repeated export.
4. Complete cross-cutting validation and diagram consistency before reporting implementation complete.

## Test-Task Mapping

| Spec verification | Task coverage |
| --- | --- |
| TC-01 | T006, T007, T009, T026 |
| TC-02 | T021, T022, T026 |
| TC-03 | T009, T010, T011, T026 |
| TC-04 | T011, T027 |
| TC-E01 | T006, T021, T026 |
| TC-E02 | T021, T022 |
| TC-E03 | T021, T022, T026 |
| TC-E04 | T007, T022, T026 |
| TC-E05 | T008, T009, T010, T023, T026 |
| TC-E06 | T007, T011, T026 |
| TC-E07 | T006, T007 |
| TC-E08 | T006 |
| TC-E09 | T008, T009, T011, T022, T023 |
| TC-E10 | T011, T027 |

## Phase 6: Convergence

- [X] T031 CRITICAL Preserve keyboard focus on the teacher export action during same-activity revision and status refreshes in `src/client/components/TeacherBuzzerActivity.tsx`. Keep the control focusable while guarding unavailable actions. Test focus preservation and blocked submissions in `tests/unit/client/teacher-buzzer-activity.test.tsx`, per Constitution VI, FR-011, TC-04 and T011/T027.
- [X] T032 Preserve Sheets cell types in final preflight and timeout read-back in `src/server/guided-notes/google-sheets-writer.ts` and `src/server/buzzer-activity/buzzer-results-export-service.ts`. Treat a formula with the same text as a previously exported literal as an external edit. Reject the batch without writing and avoid confirming a planned literal from a formula during recovery. Add coverage in `tests/unit/server/google-sheets-writer.test.ts` and `tests/unit/server/buzzer-results-export-recovery.test.ts`, per FR-008, FR-009, TC-E06 and T007/T008.
- [X] T033 Bind pending-operation recovery to the original activity and teacher in `src/server/buzzer-activity/buzzer-results-export-service.ts`. A replacement activity using the same source sees only the write restriction, receives `recoverableOperation: null`, and cannot trigger read-back of the old operation. Update the replacement/restart tests in `tests/unit/server/buzzer-results-export-service.test.ts` and the teacher guidance in `src/client/components/TeacherBuzzerActivity.tsx`, per FR-007, FR-009, TC-E09, the export status contract and T018/T023.
- [X] T034 Resolve completed operation replay or expiry before blocking new writes for a same-document pending batch in `src/server/buzzer-activity/buzzer-results-export-service.ts`. With another operation pending, return the latest completed request's original summary and current settlement or reject an older completed ID as `EXPORT_OPERATION_EXPIRED`, without calling Google in either case. Add regression coverage in `tests/unit/server/buzzer-results-export-service.test.ts`, per FR-005, TC-E09 and T024.
- [X] T035 Discard superseded status, summary and error responses in `src/client/components/TeacherBuzzerActivity.tsx` and retain a known pending write restriction until a fresh response confirms settlement. Test out-of-order queries, activity replacement during an export, and a failed status refresh after a pending result in `tests/unit/client/teacher-buzzer-activity.test.tsx`, per FR-009, FR-011, TC-E05, the export status contract and T011/T020.

## Phase 7: Convergence

- [X] T036 Resolve timeout read-back against definitive upstream settlement before replying in `src/server/buzzer-activity/buzzer-results-export-service.ts`. If the original batch settles while target cells are being read, return the persisted success or definitive rejection and the current document restriction instead of returning stale pending or unconfirmed status. Add delayed read-back regressions for late success, definite rejection, and a newer in-flight batch in `tests/unit/server/buzzer-results-export-recovery.test.ts`, per FR-009, TC-E05, TC-E09 and T023.
- [X] T037 Keep export status scoped to the current activity in `src/client/components/TeacherBuzzerActivity.tsx`. If a prior activity reports a pending or uncertain write after the activity changes, request current status without applying the old operation's restriction, recovery metadata or message to the new activity. Preserve a known restriction for the current activity when a refresh fails. Add delayed old pending success and pending error regressions in `tests/unit/client/teacher-buzzer-activity.test.tsx`, per FR-009, FR-011 and T035.
- [X] T038 Resolve transient Windows atomic-save failures during repeated saves in `src/server/guided-notes/encrypted-guided-notes-store.ts` and `tests/unit/server/encrypted-guided-notes-store.test.ts`. Capture the failing filesystem stage and safe error code, retry transient rename locks with bounded backoff, preserve atomic replacement and encryption, and verify repeated round-trips and v2 migration writes; record results in `specs/005-buzzer-results-export/quickstart.md`, per plan: encrypted aggregate storage and T003/T005/T029.

## Phase 8: Convergence

- [X] T039 Derive pending-write guidance from the current activity source status in `src/client/components/TeacherBuzzerActivity.tsx`. While a batch may still apply, explicitly ask the teacher and collaborators to pause spreadsheet edits, including after reload in a phase that has no export control. When an authoritative status reports settlement, clear stale pending-only messaging while preserving any valid cell-value summary. Added regressions for pending status in preparation and a same-revision pending-to-settled poll in `tests/unit/client/teacher-buzzer-activity.test.tsx`, per FR-009, TC-E05 and plan: timeout recovery.

## Phase 9: Convergence

- [X] T040 Make transient atomic-replacement retry coverage deterministic in `tests/unit/server/encrypted-guided-notes-store.test.ts`. Assert the intended retry sequence with a controlled rename dependency, independently of retries from the real filesystem. Keep real-file checks for successful encrypted replacement, preserved data after exhaustion, and temporary-file cleanup. Repeated the storage suite three times and recorded the results in `specs/005-buzzer-results-export/quickstart.md`, per plan: encrypted aggregate storage, T029 and T038.
