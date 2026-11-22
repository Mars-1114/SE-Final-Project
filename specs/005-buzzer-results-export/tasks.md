# Tasks: 005 - 搶答結果匯出

**Input**: Design documents from `specs/005-buzzer-results-export/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/buzzer-results-export-api.md`, `quickstart.md`

**Organization**: The two P1 stories share the export foundation. US2 depends on the first-export path and can be verified from a saved US1 export fixture.

**Task format**: `- [ ] TNNN [P] [USn] Action with exact file path`. A `[P]` task can run with the other tasks in its listed group after their shared prerequisites. Paths are relative to the repository root.

## Phase 1: Setup

**Purpose**: Configure the existing application for Google Picker and document local development setup.

- [ ] T001 [P] Add empty public OAuth client ID, Picker API key, and Cloud project number settings and a server-only `GOOGLE_OAUTH_CLIENT_SECRET` placeholder in `.env.example`. Document origin/API restrictions and keep the secret out of Vite config.
- [ ] T002 [P] Document Google Drive, Sheets and Picker API enablement, OAuth Web client and server-only secret, Picker key restrictions, synthetic sheet, and local setup in `README.md`.

---

## Phase 2: Foundational

**Purpose**: Establish persisted export state and shared request/response types before either story is implemented.

- [ ] T003 [P] Add encrypted-store v1/v2-to-v3 migration tests, including a pending operation surviving restart and activity replacement with the same source, while notes, activities, rounds, and submissions are preserved, in `tests/unit/server/encrypted-guided-notes-store.test.ts`.
- [ ] T004 [P] Define exchange and confirmation DTOs, export/status requests and responses, current `writeSettlement`, recovery reference, error codes, and disjoint `writtenResultCount`, `placeholderCount` (retained and restored), and `unchangedResultCount` summary fields in `src/shared/buzzer-results-export-contracts.ts`.
- [ ] T005 Implement v3 validation and v1/v2 migration for original import snapshots, per-activity last-export state and completed operation IDs, and one pending operation per source file across activities in `src/server/guided-notes/encrypted-guided-notes-store.ts` and `src/server/buzzer-activity/activity-model.ts`.

**Checkpoint**: Existing encrypted classroom data remains readable, the new state shape is validated, and shared API types are available.

---

## Phase 3: User Story 1 - 將搶答結果匯出至原學習單 (Priority: P1) 🎯 MVP

**Goal**: Let a teacher export current results from an ended round or finished activity to the original answer cells, while preserving placeholders, unrelated sheet content, and the student-facing view.

**Independent Test**: Import a synthetic sheet with answer markers in multiple worksheets and positions, end rounds, export, and verify winner strings, unchanged placeholders, untouched formatting/non-target cells, and no student-side export data. Refresh the teacher page and verify that an unexpired authorization for the same activity is reused.

### Tests for User Story 1 (REQUIRED)

- [ ] T006 [P] [US1] Add service unit tests for stage eligibility, current authoritative winner formatting, empty/no-started results, duplicate mappings, multiline/special-character answers, and leading-zero group codes (TC-01, EC-01, EC-07, EC-08) in `tests/unit/server/buzzer-results-export-service.test.ts`.
- [ ] T007 [P] [US1] Test source mapping and moved/missing targets, including a unique moved marker with no original coordinates, preflight conflicts, atomic updates, and `userEnteredValue`-only fields (TC-01, EC-04, EC-06, EC-07) in `tests/unit/server/google-sheets-writer.test.ts`.
- [ ] T008 [P] [US1] Test all-planned, all-old, mixed and unreadable read-back results and independently test whether the original batch can still settle. An old-value read, matching planned values, transport failure, or process restart alone cannot permit a second write; definitive rejection permits a fresh preflight and revalidation (EC-05, EC-09) in `tests/unit/server/buzzer-results-export-recovery.test.ts`.
- [ ] T009 [P] [US1] Add a first-export integration journey using a synthetic multi-tab source and both ending phases; assert teacher-only authorization, current revision, untouched non-target content and student DTO/SSE. Test OAuth origin/header checks, one-time attempts, denied edit permission, revocation, source failure, idempotency, and teacher-only status reads without Google calls (TC-01, TC-03, TC-E05, TC-E09) in `tests/integration/buzzer-results-export.test.ts`.
- [ ] T010 [P] [US1] Test GIS code popup, Picker cancel and wrong-file handling, browser token disposal, same-teacher/activity authorization reuse after refresh without another Picker or code exchange, and reauthorization after expiry, revocation or a new activity even with the same spreadsheet (TC-03, EC-05) in `tests/unit/client/google-sheets-authorization.test.ts`.
- [ ] T011 [P] [US1] Test phase gating, pre-export pause-editing warning, empty/success/error feedback, repeated-click suppression, mouse and keyboard reachability, and focus, active input and scroll stability during background updates. Test matching read-back with a pending batch, warning and write restriction after page refresh, and release only after settled status (TC-04, TC-E06, TC-E09, TC-E10) in `tests/unit/client/teacher-buzzer-activity.test.tsx`.

### Implementation for User Story 1

- [ ] T012 [P] [US1] Capture immutable original source document ID, worksheet, answer-cell address and placeholder for every activity question when creating an activity from Guided Notes in `src/server/buzzer-activity/activity-model.ts` and `src/server/buzzer-activity/buzzer-activity-service.ts`. Serve the source ID through the protected Picker exchange defined in the API contract.
- [ ] T013 [P] [US1] Implement GIS code popup and Sheets-only Picker and clear the temporary Picker token on close in `src/client/buzzer-activity/google-sheets-authorization.ts`.
- [ ] T014 [P] [US1] Implement a Google Sheets writer that reads spreadsheet/sheet metadata and target values by saved mapping, validates all targets before writing, and submits one `batchUpdate` with `UpdateCells` field masks limited to `userEnteredValue` in `src/server/guided-notes/google-sheets-writer.ts`.
- [ ] T015 [P] [US1] Implement single-use code exchange and pending Picker selection, Drive edit capability validation, and short-lived in-memory teacher/activity/source bindings. Clear candidates on cancel and bindings on expiry, revocation, logout or new activity. Use the server-only secret and never retain refresh tokens in `src/server/buzzer-activity/google-sheets-authorization.ts`.
- [ ] T016 [US1] Freeze authoritative ended-round results and derive answer or placeholder per question. Recover missing legacy mappings only from saved original import evidence matching both note and source document. Reject the entire batch with affected question numbers when evidence is missing, even if the live sheet has a unique matching marker, in `src/server/buzzer-activity/buzzer-results-export-service.ts`.
- [ ] T017 [US1] Persist a per-source pending operation before the batch, release the local classroom mutation coordinator after dispatch, and patch only that operation in the latest encrypted aggregate after response or bounded read-back. Keep same-source writes blocked across activity changes/restarts until definitive upstream settlement; retrying an unresolved operation only reads (EC-05, EC-09) in `src/server/buzzer-activity/buzzer-results-export-service.ts`.
- [ ] T018 [US1] Wire teacher-only OAuth exchange, selection confirmation, export and read-only status routes with current page session, exact origin, custom header, no-store responses, validation and stable errors in `src/server/buzzer-activity/buzzer-activity-routes.ts` and `src/server/app.ts`; connect successful teacher logout to grant invalidation through `src/server/auth/auth-routes.ts`.
- [ ] T019 [US1] Add typed exchange, selection confirmation, export and read-only status requests, including activity ID, expected revision and operation ID, plus typed read-only retry outcomes in `src/client/api/buzzer-activity-api.ts`.
- [ ] T020 [US1] Add the Traditional Chinese export action, pause-editing warning, phase/sync gating, in-place and read-only retry feedback, reuse of active authorization after refresh, and separate counts for written answers and all placeholder questions. Restore and refresh the document write status through the protected read-only endpoint; keep the warning and disable new writes until settlement in `src/client/components/TeacherBuzzerActivity.tsx`.

**Checkpoint**: US1 is independently usable for a first export. TC-01, TC-03, TC-04 and the US1 tests for EC-01 and EC-04–EC-10 pass. US2 adds the recall-during-export integration test.

---

## Phase 4: User Story 2 - 更新先前匯出的結果 (Priority: P1)

**Goal**: After a teacher recalls an answer, let a subsequent export update the same original cell to the current replacement winner or restore the original placeholder when no valid answer remains or the question was deleted.

**Independent Test**: Seed the activity with a confirmed first export, recall the winning answer, export again with and without a replacement, delete a question and re-export, then repeat an unchanged export. Verify one value in the same cell, the retained/restored placeholder count, and no stale answer. Hold one request in flight and verify a recall affects only the next eligible export.

### Tests for User Story 2 (REQUIRED)

- [ ] T021 [P] [US2] Test replacement, unchanged answers, restore vs. retain placeholders, and a mixed batch with both placeholder outcomes contributing to one `placeholderCount` (TC-02, EC-01–EC-03) in `tests/unit/server/buzzer-results-export-reexport.test.ts`.
- [ ] T022 [P] [US2] Add an integration journey for first export, recall/replacement, no valid winner, deleted question, and unchanged re-export. Assert the placeholder total includes retained and restored values and legacy records without original coordinates fail closed. Complete operations A then B, replay A and assert expiry with no Google call; replay B and assert its original summary and current settlement without writing (TC-02, EC-02–EC-04, TC-E09) in `tests/integration/buzzer-results-export-revisions.test.ts`.
- [ ] T023 [P] [US2] Hold the first Google batch in flight and recall the winner. Verify the recall commits, the batch keeps its original snapshot, and late completion preserves the new classroom state. Verify retries and new same-source activities dispatch no overlapping writes; after definitive settlement, the next write uses the latest snapshot. Cover late success, definitive rejection, and unresolved transport after restart (TC-E09) in `tests/integration/buzzer-results-export-concurrency.test.ts`.

### Implementation for User Story 2

- [ ] T024 [US2] Use saved per-question export values as the permitted preflight baseline, update only the original cell after a recall, restore the immutable placeholder for no winner/deleted questions, and replay the most recent completed request without writing. Record completed operation IDs atomically with the latest summary, reject older completed IDs before preflight, and return current settlement separately in `src/server/buzzer-activity/buzzer-results-export-service.ts`.
- [ ] T025 [US2] Keep the teacher export action available for later ended-stage revisions, refresh the expected activity revision after recall/background updates, and prevent stale or duplicate requests from being submitted in `src/client/components/TeacherBuzzerActivity.tsx` and `src/client/api/buzzer-activity-api.ts`.

**Checkpoint**: US1 and US2 both pass independently from a seeded first-export state; updates replace the old value in place, empty results restore the original placeholder, and the in-flight ordering test passes.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Validate the complete feature against the specification, constitution, quickstart, and architecture diagrams.

- [ ] T026 Execute the synthetic Google quickstart for same-activity refresh, new activity with the same spreadsheet, permission failures, retained/restored counts, legacy moved targets and late-response recovery, including matching values while still pending and ordered completed-operation replays. Record actual results in `specs/005-buzzer-results-export/quickstart.md`.
- [ ] T027 Verify 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels at 100% zoom. Use available space for primary controls and work areas, keep outer scrolling at zero and internal overflow reachable by mouse and keyboard without clipping, and verify background updates preserve active input, its value, caret/selection, focus and page/internal scroll. Record results in `specs/005-buzzer-results-export/quickstart.md`; adjust `src/client/components/TeacherBuzzerActivity.tsx`, `src/client/styles.css` or `tests/unit/client/teacher-buzzer-activity.test.tsx` if needed.
- [ ] T028 Review `src/server/buzzer-activity/buzzer-activity-routes.ts`, `src/server/buzzer-activity/google-sheets-authorization.ts`, `src/server/buzzer-activity/activity-event-hub.ts`, `src/shared/buzzer-results-export-contracts.ts` and `src/client/components/StudentBuzzerActivity.tsx` for secret handling, no sensitive logs and no student-side export state. Verify the short-lived Picker token appears only in the protected exchange response.
- [ ] T029 Run `npm run typecheck`, `npm run test:run`, and `npm run build`, then record actual outcomes and any blocked cases in `specs/005-buzzer-results-export/quickstart.md`.
- [ ] T030 Verify the final implementation against `diagrams/buzzer-results-export-components.puml`, `diagrams/buzzer-results-export-classes.puml` and `diagrams/buzzer-results-export-sequence.puml`, including activity authorization and pending writes. If changes are required, rerender the affected PNGs and rerun any affected validation from `specs/005-buzzer-results-export/quickstart.md`.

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
