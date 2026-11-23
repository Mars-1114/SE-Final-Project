---

description: "Task list for feature 006 question groups"
---

# Tasks: 006 - 題組支援

**Input**: Design documents from `specs/006-question-groups/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/question-groups.md`, and `quickstart.md`

**Tests**: Required for every feature case TC-01–TC-08 and edge-case TC-E01–TC-E10. Test tasks below map to the Verification Plan in `specs/006-question-groups/spec.md`.

**Diagrams**: Keep the component, class, and sequence PlantUML diagrams in `diagrams/` aligned with the implementation and perform a final consistency review.

**Organization**: Tasks follow the three P1 user stories. Since the stories share imported group metadata and activity snapshots, implementation order is US1 → US2 → US3.

## Phase 1: Setup (Shared Fixtures)

**Purpose**: Prepare reusable synthetic data for mixed single-question and group cases.

- [X] T001 [P] Extend the synthetic workbook fixture with the six-question sample shape, separated group members, malformed markers, and answer-area cases in `tests/unit/server/guided-notes-fixtures.ts`
- [X] T002 [P] Add grouped and legacy single-question activity snapshot builders for service and client tests in `tests/unit/server/buzzer-activity-fixtures.ts`

---

## Phase 2: Foundational (Shared Data Compatibility)

**Purpose**: Define and preserve the optional group metadata used by all three stories.

**⚠️ CRITICAL**: Complete this phase before implementing user stories.

- [X] T003 Add nullable `groupNumber` to Guided Notes and activity question contracts while keeping existing single-question payloads valid in `src/shared/guided-notes-contracts.ts` and `src/shared/buzzer-activity-contracts.ts`
- [X] T004 Normalize missing legacy `groupNumber` fields as single questions and preserve grouped metadata in encrypted records and activity snapshots without changing aggregate format v3 in `src/server/guided-notes/encrypted-guided-notes-store.ts` and `src/server/buzzer-activity/activity-model.ts`
- [X] T005 Add compatibility and round-trip tests for absent legacy metadata and persisted grouped metadata in `tests/unit/server/encrypted-guided-notes-store.test.ts` and `tests/unit/server/buzzer-activity-model.test.ts`

**Checkpoint**: Shared contracts and stored records can represent groups while reading existing single-question data.

---

## Phase 3: User Story 1 - 匯入並辨識題組 (Priority: P1)

**Goal**: Import mixed worksheets, validate group membership and answer-area pairing, and show group membership in Guided Notes.

**Independent Test**: Import the six-question sample and a synthetic workbook with nonadjacent members across worksheets. Verify two groups, two singles, six question numbers and six matching answer areas; verify malformed workbooks are rejected as a whole with located errors.

### Tests for User Story 1 (REQUIRED)

- [X] T006 [P] [US1] Add parser tests for TC-01, TC-02, TC-E01, TC-E02, TC-E03, and TC-E04: valid mixed groups, cross-sheet membership, collisions, canonical-number errors, empty text, singleton groups, and missing/orphan/duplicate markers in `tests/unit/server/marker-parser.test.ts`
- [X] T007 [P] [US1] Add import and management-view tests for TC-01–TC-02 and whole-import rejection with no partial current note in `tests/integration/guided-notes-import.test.ts` and `tests/unit/client/guided-notes-management.test.tsx`

### Implementation for User Story 1

- [X] T008 [US1] Parse `$G{group}_Q{number}_{text}$` alongside single-question markers, pair A markers by globally unique question number, validate canonical IDs and group size, and report located errors in `src/server/guided-notes/marker-parser.ts`
- [X] T009 [US1] Carry parsed `groupNumber` through import, current-note persistence, and current-question DTO mapping while keeping the source worksheet read-only in `src/server/guided-notes/guided-notes-service.ts` and `src/server/guided-notes/encrypted-guided-notes-store.ts`
- [X] T010 [US1] Display group labels and membership alongside single questions in the current Guided Notes panel in `src/client/components/GuidedNotesCurrentPanel.tsx`

**Checkpoint**: US1 passes its parser, import, persistence, and display tests independently.

---

## Phase 4: User Story 2 - 整組選取或刪除題組 (Priority: P1)

**Goal**: Let teachers select a group as one round-selection unit and delete all members of a group as one confirmed operation.

**Independent Test**: Select one group plus one single question and start a round; verify all and only the selected questions are included. Delete another group and verify its questions and answer areas are removed together; cancel and partial/stale requests leave state unchanged.

### Tests for User Story 2 (REQUIRED)

- [X] T011 [P] [US2] Add server tests for TC-03 and TC-E05: complete group expansion, mixed group/single rounds, partial or stale selections, used questions, the fixed activity-snapshot order in a grouped round despite the group being selected first, single-only order compatibility, and no phase or used-question mutation on rejection in `tests/unit/server/buzzer-activity-model.test.ts` and `tests/unit/server/buzzer-activity-service.test.ts`
- [X] T012 [P] [US2] Add deletion tests for TC-04, TC-E05, and TC-E09: group deletion, cancel, partial/stale group rejection, active-note guard, stale revision, and refusal to delete the last complete group, with a Traditional Chinese prompt to delete the whole worksheet and all questions, answer areas, and revision preserved in `tests/unit/client/guided-notes-management.test.tsx` and `tests/integration/guided-notes-management.test.ts`
- [X] T013 [P] [US2] Add teacher preparation UI tests for TC-03 and TC-E05 covering a single group control, all-member request expansion, independent singles, and rejection feedback in `tests/unit/client/teacher-buzzer-activity.test.tsx` and `tests/integration/buzzer-activity-authorization.test.ts`

### Implementation for User Story 2

- [X] T014 [US2] Validate complete group selections against the activity snapshot and reject stale, used, unknown, or partial selections atomically. Store grouped rounds in activity snapshot order and preserve single-only round ordering in `src/server/buzzer-activity/activity-model.ts` and `src/server/buzzer-activity/buzzer-activity-service.ts`
- [X] T015 [US2] Render each group as one ordered teacher selection control and expand selecting or clearing it to all member question numbers in `src/client/components/TeacherBuzzerActivity.tsx`
- [X] T016 [US2] Present a group as one delete item, submit every member number on confirmation, and preserve cancel behavior in `src/client/components/GuidedNotesCurrentPanel.tsx` and `src/client/components/DeleteQuestionsDialog.tsx`
- [X] T017 [US2] Revalidate group completeness, note identity/revision, teacher access, activity-use guard, and the existing at-least-one-question rule inside the coordinated deletion in `src/server/guided-notes/guided-notes-service.ts`

**Checkpoint**: US2 round selection and deletion work as complete group operations; invalid operations leave existing state unchanged.

---

## Phase 5: User Story 3 - 一次送出題組答案 (Priority: P1)

**Goal**: Display each group member with its own answer field and make submission, recall, and resubmission group-atomic while retaining per-question results.

**Independent Test**: Submit all answers for a group once and verify separate per-question results. In a mixed batch, reject an incomplete group with missing IDs while accepting other valid groups and singles; then recall/resubmit the group and verify return-lock behavior.

### Tests for User Story 3 (REQUIRED)

- [X] T018 [P] [US3] Add service, model, and integration tests for TC-05, TC-06, TC-E06, TC-E07, and TC-E10: complete and mixed batches, incomplete-group rejection, blank-group skip, Unicode bounds, and a direct endpoint regression where a group with a 2,001-code-point answer saves nothing, its receipt names the invalid member, and a valid group and standalone question in the same request both save. Verify unchanged standalone-only validation, plus atomic storage failure, idempotency, deadline, and pause/end arbitration. Verify ranking with group members 1 and 3 and single 2 in fixed round order. Verify member-number whole-group recall, removal from every member question's ranking, teacher submission count, and answer-rate numerator. Check partial resubmission rejection, shared new receive time on complete resubmission, and recall rejection during pause or after round end. Verify that teacher return promotes the next eligible answer for the target question only and locks group recall and resubmission without further state changes in `tests/unit/server/buzzer-activity-model.test.ts`, `tests/unit/server/buzzer-activity-service.test.ts`, and `tests/integration/buzzer-activity-submissions.test.ts`
- [X] T019 [P] [US3] Add student UI tests for TC-05, TC-06, TC-E06, and TC-E10: separate member fields, a single shared submit entry for groups with standalone per-question submit preserved, and an overlength member that reaches the mixed-batch endpoint without blocking valid units. Verify the rejected group retains its drafts, the invalid member and reason are shown, and accepted units update their status. Cover a single whole-group recall action, complete resubmission, partial resubmission errors, pause/end restrictions, and lock after a teacher returns any member in `tests/unit/client/buzzer-activity-submissions.test.tsx`

### Implementation for User Story 3

- [X] T020 [US3] Keep request-shape, authorization, and round checks at the existing boundary. In the existing submission validator and service, classify candidates by snapshot and validate length and completeness per unit when a group is attempted. Reject a group with an invalid member and identify the question and reason in the receipt while processing other eligible units. Preserve standalone-only validation, blank-group skipping, shared receive time, and ranking in stored round order in `src/server/buzzer-activity/buzzer-activity-service.ts` and `src/server/buzzer-activity/activity-model.ts`
- [X] T021 [US3] Expand recall from a member number to the full group, require all members to be eligible, reject partial resubmission, and lock that student's group after any member is returned while retaining per-question teacher return behavior in `src/server/buzzer-activity/buzzer-activity-service.ts`
- [X] T022 [US3] Render separate member fields with the shared “一次送出” action for group submissions and resubmissions, and retain “送出本題” for standalone questions. Remove the whole-batch length guard for batches with an attempted group and forward nonblank candidates. Apply mixed receipts by preserving rejected drafts, showing invalid question numbers and reasons, and updating accepted units. Expose one group recall action and show the returned-member lock reason in `src/client/components/StudentBuzzerActivity.tsx` and `src/client/api/buzzer-activity-api.ts`

**Checkpoint**: US3 submits, recalls, and resubmits complete groups atomically while preserving each question's result and existing single-question behavior.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Verify persistence, authorization, viewport behavior, release checks, and architecture consistency across all stories.

- [X] T023 [P] Add TC-07 and TC-E09 coverage for restart persistence, legacy data, student-group answer isolation, rank fields absent in student responses and ranks absent from student UI in every phase, revoked/expired-session selection and submission, redacted logs, and unchanged source worksheets in `tests/integration/guided-notes-import.test.ts`, `tests/integration/buzzer-activity-authorization.test.ts`, `tests/integration/buzzer-activity-storage-block.test.ts`, and `tests/unit/client/buzzer-activity-submissions.test.tsx`
- [X] T024 [P] Add or update TC-08 and TC-E08 viewport and live-update checks for all four sizes at 100% zoom, use of available space for primary controls and work areas, zero page-level scrolling in both axes, full internal overflow access by mouse and keyboard without hiding or clipping long group content, and preservation of the active field, value, focus, caret, selection, and scroll during background refresh in `tests/unit/client/guided-notes-viewport.test.tsx`, `tests/unit/client/buzzer-activity-viewport.test.tsx`, and `specs/006-question-groups/quickstart.md`; record manual browser results in `specs/006-question-groups/implementation-report.md`
- [X] T025 Run `npm run typecheck`, `npm run test:run`, and `npm run build`, perform the quickstart SC-005 timer checks for TC-03 (30 seconds) and TC-05 (120 seconds), then record elapsed times and pass/fail, exact command results, and reasons for any skipped manual cases. Map the results to TC-01–TC-08 and TC-E01–TC-E10 in `specs/006-question-groups/implementation-report.md`
- [X] T026 Compare the completed import, selection/deletion, submission, recall, and return behavior with the component, class, and sequence diagrams; update and render all three PlantUML sources and PNGs if they diverge in `diagrams/question-groups-components.puml`, `diagrams/question-groups-classes.puml`, `diagrams/question-groups-sequence.puml`, `diagrams/question-groups-components.png`, `diagrams/question-groups-classes.png`, and `diagrams/question-groups-sequence.png`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies; T001 and T002 can run in parallel.
- **Foundational (Phase 2)**: Depends on Setup; shared contracts and legacy compatibility block all stories.
- **US1 (Phase 3)**: Depends on Foundation; establishes parsed, persisted, and displayed group membership.
- **US2 (Phase 4)**: Depends on US1 metadata; server and UI work can be split after the US2 tests are in place.
- **US3 (Phase 5)**: Depends on US1 metadata and US2 round selection so a complete grouped round can be exercised end to end.
- **Polish (Phase 6)**: Depends on all three stories; final validation and diagram review cover the integrated implementation.

### User Story Dependencies

- **US1 (P1)**: Starts after Foundation; no dependency on another story.
- **US2 (P1)**: Starts after US1 because the teacher selection and deletion units depend on imported group membership.
- **US3 (P1)**: Starts after US2 because group answer lifecycle is exercised in rounds that can select complete groups.

### Within Each User Story

- Complete the story's test tasks before its checkpoint.
- Parser and import persistence precede the US1 group display.
- Server validation and client grouping both use the imported `groupNumber` and activity snapshot.
- Group batch submission precedes recall/resubmission integration; recall/resubmission reuses the existing submission and operation coordination.

### Parallel Opportunities

- **Setup**: T001 and T002 touch separate fixture files.
- **US1**: Write T006 parser tests and T007 integration/client tests in parallel. Implement T008 parsing, then T009 persistence and DTO mapping, then T010 display. Require both test tasks to pass at the US1 checkpoint.
- **US2**: T011 round-service tests, T012 deletion tests, and T013 teacher UI tests use separate suites. T014 server round validation, T015 teacher UI, and T016 deletion UI can proceed independently after US1.
- **US3**: T018 server/integration tests and T019 student UI tests can be developed in parallel; T022 client work is independent of the server implementation once its contract behavior is fixed.
- **Polish**: T023 authorization/persistence tests and T024 viewport checks touch separate test suites and can run in parallel.

## Parallel Example: User Story 1

```text
Task T006: parser validation and cross-sheet grouping tests in tests/unit/server/marker-parser.test.ts
Task T007: import and management-view tests in tests/integration/guided-notes-import.test.ts and tests/unit/client/guided-notes-management.test.tsx
```

## Parallel Example: User Story 2

```text
Task T011: round-selection server tests in tests/unit/server/buzzer-activity-model.test.ts and tests/unit/server/buzzer-activity-service.test.ts
Task T012: group-deletion tests in tests/unit/client/guided-notes-management.test.tsx and tests/integration/guided-notes-management.test.ts
Task T013: teacher selection UI tests in tests/unit/client/teacher-buzzer-activity.test.tsx
```

## Parallel Example: User Story 3

```text
Task T018: grouped submission and arbitration tests in tests/unit/server/buzzer-activity-service.test.ts and tests/integration/buzzer-activity-submissions.test.ts
Task T019: student group lifecycle UI tests in tests/unit/client/buzzer-activity-submissions.test.tsx
```

## Implementation Strategy

### First Independently Verifiable Increment

1. Complete Setup and Foundational phases.
2. Complete US1 and verify import, validation, persistence, and display independently.
3. Treat US1 as the first reviewable vertical slice; it does not complete the full question-group MVP by itself.

### Complete Feature MVP

1. Complete US1 to establish authoritative group membership.
2. Complete US2 to make teacher selection and deletion group-safe.
3. Complete US3 to support group submission, recall, and resubmission while retaining per-question outcomes.
4. Complete Phase 6 checks; all three P1 stories are required for the feature scope in `specs/006-question-groups/spec.md`.

## Verification Plan Mapping

| Spec case | Coverage task(s) | Primary suite / artifact |
| --- | --- | --- |
| TC-01 | T006, T007 | `tests/unit/server/marker-parser.test.ts`; `tests/integration/guided-notes-import.test.ts` |
| TC-02 | T006, T007 | `tests/unit/server/marker-parser.test.ts`; `tests/integration/guided-notes-import.test.ts` |
| TC-03 | T011, T013, T025 | `tests/unit/server/buzzer-activity-service.test.ts`; `tests/unit/client/teacher-buzzer-activity.test.tsx`; SC-005 teacher timing in `implementation-report.md` |
| TC-04 | T012 | `tests/unit/client/guided-notes-management.test.tsx`; `tests/integration/guided-notes-management.test.ts` |
| TC-05 | T018, T019, T025 | `tests/unit/server/buzzer-activity-service.test.ts`; `tests/integration/buzzer-activity-submissions.test.ts`; `tests/unit/client/buzzer-activity-submissions.test.tsx`; SC-005 student timing in `implementation-report.md` |
| TC-06 | T018, T019 | `tests/unit/server/buzzer-activity-service.test.ts`; `tests/integration/buzzer-activity-submissions.test.ts`; `tests/unit/client/buzzer-activity-submissions.test.tsx` |
| TC-07 | T023 | `tests/integration/guided-notes-import.test.ts`; `tests/integration/buzzer-activity-authorization.test.ts`; `tests/integration/buzzer-activity-storage-block.test.ts`; `tests/unit/client/buzzer-activity-submissions.test.tsx` |
| TC-08 | T024 | `tests/unit/client/guided-notes-viewport.test.tsx`; `tests/unit/client/buzzer-activity-viewport.test.tsx`; `specs/006-question-groups/quickstart.md` |
| TC-E01 | T006 | `tests/unit/server/marker-parser.test.ts` |
| TC-E02 | T006 | `tests/unit/server/marker-parser.test.ts` |
| TC-E03 | T006 | `tests/unit/server/marker-parser.test.ts` |
| TC-E04 | T006 | `tests/unit/server/marker-parser.test.ts` |
| TC-E05 | T011, T012, T013 | `tests/unit/server/buzzer-activity-service.test.ts`; `tests/integration/guided-notes-management.test.ts`; `tests/unit/client/teacher-buzzer-activity.test.tsx` |
| TC-E06 | T018, T019 | `tests/unit/server/buzzer-activity-service.test.ts`; `tests/unit/server/buzzer-activity-model.test.ts`; `tests/integration/buzzer-activity-submissions.test.ts`; `tests/unit/client/buzzer-activity-submissions.test.tsx` |
| TC-E07 | T018 | `tests/unit/server/buzzer-activity-service.test.ts`; `tests/integration/buzzer-activity-submissions.test.ts` |
| TC-E08 | T024 | `tests/unit/client/guided-notes-viewport.test.tsx`; `tests/unit/client/buzzer-activity-viewport.test.tsx`; `specs/006-question-groups/quickstart.md` |
| TC-E09 | T012, T013, T023 | `tests/integration/guided-notes-management.test.ts`; `tests/integration/buzzer-activity-authorization.test.ts`; `tests/integration/buzzer-activity-storage-block.test.ts` |
| TC-E10 | T018, T019 | `tests/unit/server/buzzer-activity-model.test.ts`; `tests/unit/server/buzzer-activity-service.test.ts`; `tests/integration/buzzer-activity-submissions.test.ts`; `tests/unit/client/buzzer-activity-submissions.test.tsx` |

## Notes

- `[P]` tasks use separate files and have no unmet task dependency.
- Every task is assigned to a user story phase or a shared phase, and each task names the implementation, test, diagram, or report path it changes.
- This task-generation phase does not execute product tests; T025 is an implementation-phase validation task.

## Phase 7: Convergence

- [X] T027 CRITICAL Remove the group-specific submit button in `src/client/components/StudentBuzzerActivity.tsx`. Use the shared “一次送出” action for group submission and resubmission, retain standalone “送出本題” and whole-group recall, and update `tests/unit/client/buzzer-activity-submissions.test.tsx` to verify that shared submission considers other eligible drafts. Recheck TC-05 timing using the shared action and record the result in `specs/006-question-groups/implementation-report.md` per Constitution I, FR-010, TC-05–TC-06, and T019/T022 (contradicts)
- [X] T028 CRITICAL Extend `tests/unit/server/buzzer-activity-service.test.ts` with a complete two-member group before, exactly at, and after the deadline, and at earlier, equal, and later receive times relative to teacher pause and early end. Assert whole-group acceptance or rejection, preserve accepted answers across phase changes, and confirm replay does not duplicate submissions, per Constitution IV, EC-08, TC-E07, and T018 (partial)
- [X] T029 CRITICAL In `src/server/buzzer-activity/buzzer-activity-service.ts`, compute each eligible answer's success-count snapshot from the in-memory state after processing preceding answers in stored round order while committing one atomic batch with a shared receive time. Update the nonadjacent-group regression in `tests/unit/server/buzzer-activity-service.test.ts` to assert that winning question 1 raises the snapshot used for question 2 from 0 to 1. Add a case where the updated snapshot changes the winner, per FR-011, FR-017, TC-06, and T018/T020 (contradicts)
- [X] T030 CRITICAL In `src/client/components/StudentBuzzerActivity.tsx` and `src/server/buzzer-activity/buzzer-activity-service.ts`, process answer length per submission unit whenever a group is attempted. Report an invalid standalone answer by question number while allowing eligible groups and singles to proceed, and preserve the existing standalone-only validation. Extend `tests/unit/client/buzzer-activity-submissions.test.tsx` and `tests/integration/buzzer-activity-submissions.test.ts` to exercise both an overlength standalone answer and an overlength group member alongside a valid complete group and a valid standalone answer, per FR-017, SC-007, TC-E06, and T018–T022 (contradicts)
- [X] T031 Complete the real-browser TC-08/TC-E08 acceptance matrix in `specs/006-question-groups/quickstart.md` using a browser with configurable CSS viewport sizes. Verify each required teacher and student view at 390×844, 768×1024, 1280×720, and 1280×600 at 100% zoom, including long content, keyboard and mouse reachability, clipping, outer scrolling, and input/focus/caret/selection/scroll preservation during background updates. Record per-view, per-size results in `specs/006-question-groups/implementation-report.md` per Constitution VI, FR-014, SC-006, and T024 (partial)
