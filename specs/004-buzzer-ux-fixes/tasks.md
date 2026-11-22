# Tasks: 004 - 搶答體驗修正

**Input**: Design documents from specs/004-buzzer-ux-fixes/

**Prerequisites**: plan.md and spec.md are required; research.md, data-model.md, contracts/, and quickstart.md are available.

**Tests**: Add or update tests for every feature and every edge case in the specification's Verification Plan. Map test tasks to TC-01–TC-05 and TC-E01–TC-E07 below.

**Diagrams**: Keep the 003/004 PlantUML sources in diagrams/ aligned with the specification and plan. Include a final implementation-to-diagram consistency check.

**Organization**: Tasks are grouped by the three user stories in priority order. This feature extends the existing React/Express implementation; it does not initialize a new app or add dependencies.

## Phase 1: Setup

**Purpose**: The repository, React/Vite/Express stack, Vitest configuration, and 001–003 activity architecture already exist. No package, environment, or application initialization task is required.

No setup task is needed.

---

## Phase 2: Foundational

**Purpose**: No new blocking service, authentication, event, or storage infrastructure is required. Each story reuses 001 page-bound sessions and 003 current-view GET, revision-only SSE, refresh controller, and encrypted classroom state.

No additional foundational task is needed. User story work can begin against the existing architecture.

---

## Phase 3: User Story 1 - 檢視自己已送出的答案 (Priority: P1) 🎯 MVP

**Goal**: Show the exact accepted answer and status to its owning group while live and in results, including after refresh or teacher return; preserve recall editing and group privacy.

**Independent Test**: Use two student groups to submit different answers. Confirm each group sees its own accepted answer and not the other's private submission. Refresh, recall, return an answer, and inspect round and activity results.

### Contract prerequisite for User Story 1

- [X] T001 [US1] Extend StudentResultQuestionDto with nullable ownAnswer using only the authenticated group's submitted/returned record in src/shared/buzzer-activity-contracts.ts.

### Tests for User Story 1 (REQUIRED)

- [X] T002 [P] [US1] Add service projection tests in tests/unit/server/buzzer-activity-service.test.ts. In rushing and paused views, verify submitted/returned own answers are visible and all other groups' answers are absent, including the current first-ranked answer. In round-ended and finished views, verify submitted/returned own answers and the public winning answer and group are visible, with all other groups' non-winning answers and private submission metadata absent (TC-01–TC-02, SC-006).
- [X] T003 [P] [US1] Test that a successful per-question receipt produces the trimmed submitted text and read-only status within 1,000 ms, preserving internal line breaks while the current-view response stays delayed beyond 1,000 ms. Also cover reload restoration, recalled draft restoration, and teacher-returned read-only text in tests/unit/client/buzzer-activity-submissions.test.tsx (TC-01, TC-E02–TC-E04, SC-001).
- [X] T004 [P] [US1] Add current-view integration cases for two-group live and result visibility, proving all other-group answers are absent from the rushing/paused payloads even if first-ranked, and that only the public winner and the viewer's own answers appear in result payloads, including a returned own answer, in tests/integration/buzzer-activity-submissions.test.ts (TC-01–TC-02, SC-006).

### Implementation for User Story 1

- [X] T005 [P] [US1] Populate the ownAnswer field in the round-ended and finished student serializer, filtering by the validated group and preserving only the existing public winner besides it, in src/server/buzzer-activity/buzzer-activity-service.ts.
- [X] T006 [P] [US1] Render submitted and returned answers from the authorized ownAnswer view, keep editable/recalled text in the local draft, and display the receipt-confirmed value with the server's existing whitespace trimming within 1,000 ms of receipt arrival, then prefer the saved text when the authorized view confirms it in src/client/components/StudentBuzzerActivity.tsx.

**Checkpoint**: User Story 1 is complete when TC-01 and TC-02 pass, the existing server state remains unchanged, and students cannot receive another group's non-winning submission.

---

## Phase 4: User Story 2 - 同步時持續填答 (Priority: P1)

**Goal**: Apply status and countdown updates without replacing the answer field, losing draft text, moving focus/caret/selection or scroll, or overwriting a newer submit/recall result. Move focus to the results heading when the focused answer area ends.

**Independent Test**: Type for 60 seconds with at least 12 updates, including mid-text insertion and selection. Then test a synchronization failure/reconnect and both countdown and teacher-triggered round end.

### Tests for User Story 2 (REQUIRED)

- [X] T007 [US2] Add controlled-update tests for stable textarea identity, text, focus, caret/selection, page/internal scroll, accepted-but-delayed refresh, concurrent input, and result-heading focus in tests/unit/client/buzzer-activity-submissions.test.tsx (TC-03, TC-E01–TC-E04, SC-002).
- [X] T008 [US2] Test failed and timed-out reads, reconnect, and retired late responses in tests/unit/client/buzzer-activity-refresh.test.tsx. In tests/unit/client/buzzer-activity-submissions.test.tsx, verify that the last authorized view, draft and focus survive recovery, the Traditional Chinese status is visible, unconfirmed answers stay unsent, and single submit, batch submit, and recall stay disabled until a fresh authorized view restores eligible actions. Cover draft isolation in tests/unit/client/student-drafts.test.ts (TC-04, TC-E04–TC-E05).

### Implementation for User Story 2

- [X] T009 [US2] Preserve the active keyed textarea and local draft across authorized background snapshots; reconcile accepted, recalled, returned, rejected, and unconfirmed answers without allowing an older snapshot to overwrite a newer operation. Keep the last authorized view, draft and active input during recovery, show the Traditional Chinese recovery status, and gate the three student mutations until a fresh authorized view applies. Update src/client/components/StudentBuzzerActivity.tsx.
- [X] T010 [US2] Track whether an answer textarea had focus before a round-end transition and move focus to a programmatically focusable results heading only in that case in src/client/components/StudentBuzzerActivity.tsx.

**Checkpoint**: User Story 2 is complete when TC-03 and TC-04 pass, including all focus, selection, value, scroll, reconnect, and stale-response checks, with no page reload or navigation.

---

## Phase 5: User Story 3 - 快速操作老師活動工作區 (Priority: P2)

**Goal**: Use the available desktop width for question navigation and current details/summary, keep phase controls visible, and make long content reachable in internal regions at all target viewports.

**Independent Test**: In preparation, rushing, paused, round-ended, and finished phases, inspect at least 20 long questions with multiple long answers at each target viewport. Reach every region with mouse and keyboard and confirm the outer page does not scroll.

### Tests for User Story 3 (REQUIRED)

- [X] T011 [P] [US3] Add viewport regressions for all five phases, 20 long questions, multiple long answers, persistent phase controls, keyboard-focusable internal regions, and no page-level overflow in tests/unit/client/buzzer-activity-viewport.test.tsx (TC-05, TC-E06–TC-E07, SC-003–SC-005).
- [X] T012 [P] [US3] Add control availability and operation regressions for preparation, rushing, paused, and result phases in tests/unit/client/teacher-buzzer-activity.test.tsx (TC-05, SC-003).

### Implementation for User Story 3

- [X] T013 [P] [US3] Separate the title/status and current phase's primary controls from long content, then arrange question navigation and selected answer details or summary in bounded, keyboard-operable regions in src/client/components/TeacherBuzzerActivity.tsx.
- [X] T014 [P] [US3] Rework the teacher desktop grid so the activity workspace uses the available width and height, and reflow its regions at 768×1024 and 390×844 without outer-page scrolling in src/client/pages/TeacherPage.tsx.

**Checkpoint**: User Story 3 is complete when the teacher can operate the primary controls while scrolling all work regions, and all content remains reachable without hiding or clipping at every specified viewport.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Validate all story behavior, constitution requirements, viewport acceptance, and diagram consistency on the integrated implementation.

- [X] T015 Run npm run typecheck, npm run test:run, and npm run build from the repository root; record exact results and any failures in specs/004-buzzer-ux-fixes/quickstart.md.
- [X] T016 Review student result payloads, event and mutation responses, answer validation, and all new user-facing strings against the group privacy, existing 003 validation rules, and Traditional Chinese constraints in src/server/buzzer-activity/buzzer-activity-service.ts, src/shared/buzzer-activity-contracts.ts, src/client/components/StudentBuzzerActivity.tsx, and specs/004-buzzer-ux-fixes/spec.md.
- [X] T017 Use a real browser at 100% zoom to verify both roles at 390×844, 768×1024, 1280×720, and 1280×600. Cover teacher preparation, rushing, paused, round-ended, and finished views and student waiting, rushing, paused, round-ended, and finished views. Check zero outer scroll, no hidden/clipped content, mouse/keyboard reachability and persistent teacher desktop controls. Run the receipt timing, recovery, privacy and focus checks from Quickstart and record evidence in specs/004-buzzer-ux-fixes/quickstart.md.
- [X] T018 Compare the integrated implementation with diagrams/buzzer-activity-components.puml, diagrams/buzzer-activity-classes.puml, diagrams/buzzer-activity-sequence.puml and their PNG renders against the accepted spec and contract. Resolve any mismatch before closing this task. When a PlantUML source changes, regenerate the PNGs and verify them against the sources. Record the final confirmation in specs/004-buzzer-ux-fixes/quickstart.md.

---

## Test Task Mapping

| Specification case | Test task(s) |
|---|---|
| TC-01, SC-001 | T002, T003, T004, T017 |
| TC-02, SC-006 | T002, T004 |
| TC-03, SC-002 | T007, T017 |
| TC-04 | T008, T017 |
| TC-05, SC-003–SC-005 | T011, T012, T017 |
| TC-E01 concurrent typing/selection/caret movement | T007, T017 |
| TC-E02 accepted submit with delayed/failed sync | T003, T007, T008 |
| TC-E03 teacher return while answer field is focused | T003, T007 |
| TC-E04 delayed old submitted state after recall | T003, T008 |
| TC-E05 disconnect/reconnect and group-local draft | T004, T008 |
| TC-E06 long content remains internally reachable | T011, T017 |
| TC-E07 1280×600 and 390×844 content/control reachability | T011, T017 |

Every feature and each edge case from the Verification Plan has a test task. T017 supplies the required real-browser viewport, focus, and scroll evidence that cannot be established by component structure assertions alone.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No setup change is needed; the current package scripts and test runner are reused.
- **Foundational (Phase 2)**: No new blocking infrastructure is needed; all stories use the existing 001–003 architecture.
- **User Stories**: US1 is the recommended MVP. US2 follows US1 because both update StudentBuzzerActivity.tsx and must share its answer/draft reconciliation. US3 has no data dependency on the student stories and can proceed in parallel after the existing architecture is understood, using separate teacher files.
- **Polish (Phase 6)**: Depends on all desired user stories. T018 is the final architecture consistency check.

### Dependency Graph

    Existing 001–003 architecture
       ├── US1 (answer visibility, recommended MVP)
       │      └── US2 (stable synchronization and focus)
       └── US3 (teacher workspace; independent of student stories)
              \____________________________/
                    Polish and final checks

### Parallel Opportunities

- **US1**: After T001 defines the result DTO, T002, T003, and T004 can be implemented in parallel because they use separate server-unit, client-unit, and integration test files.
- **US2**: Coordinate T007 and T008 after US1 because both add cases to the student component test file. The refresh-controller and draft-isolation portions of T008 can proceed independently.
- **US3**: T011 and T012 can be developed in parallel. After both tests exist, T013 and T014 can be implemented in parallel because the activity component and teacher page are separate files.
- **Across stories**: US3 implementation can proceed alongside US1 or US2 when work is split across the teacher and student files. US1 and US2 should remain sequential in a single checkout because they both edit StudentBuzzerActivity.tsx.

---

## Implementation Strategy

### MVP First (User Story 1)

1. Reuse the existing 003 app, encrypted state, and current-view route.
2. Extend the result DTO and add the server/client/privacy regression cases.
3. Implement own-answer serialization and student display.
4. Stop at the US1 checkpoint and verify answer visibility, reload, recall, teacher return, and privacy.
5. Add stable synchronization (US2) and the teacher workspace (US3) as separate increments.

### Incremental Delivery

1. Complete US1 and verify its independent test; this delivers the primary answer-visibility fix.
2. Complete US2 and verify update stability, reconnect handling, stale-response ordering, and result focus.
3. Complete US3 and verify all phases and target viewports.
4. Complete the automated suite, real-browser acceptance, privacy review, and diagram consistency check.

### Notes

- [P] marks tasks that touch separate files and can proceed without waiting for another incomplete task in that phase.
- Every story has an independent test criterion; tests for its feature and edge cases must pass before its checkpoint.
- The implementation retains current answer validation, session authorization, SSE payloads, and encrypted persistence.



## Phase 7: Convergence

- [ ] T019 CRITICAL Complete and record the remaining authenticated classroom browser acceptance in specs/004-buzzer-ux-fixes/quickstart.md after T020–T023. Measure receipt-to-correct-answer/status under a current-view response held beyond one second. Type for at least 60 seconds across at least 12 background updates and record text, focus, selection, document/internal scroll and navigation. Exercise failed and timed-out reads, reconnect with the fresh view held, action gating and recovery, round-end focus for expiry and early end, and two-group answer privacy in live and result phases. Record the scenarios, timings, outcomes and any blocked checks per Constitution IV, T017, SC-001, SC-002, SC-006 and TC-01–TC-04 (partial)
- [X] T020 Show the accepted/read-only status on each receipt-confirmed question while its authorized view is pending, together with the trimmed answer. Keep rejected or unconfirmed items unsent and defer to newer authorized submitted/returned state. Add a mixed batch regression with a held current-view response that asserts the per-question labels and text in src/client/components/StudentBuzzerActivity.tsx and tests/unit/client/buzzer-activity-submissions.test.tsx per FR-001, SC-001, TC-01 and TC-E02
- [X] T021 Restore the original saved text and editable state as soon as recall succeeds for an otherwise editable question. Keep the local result through a delay or a stale submitted snapshot, and honor newer authoritative phase and question restrictions. Test editable status and value immediately after the recall response, before the fresh view, after an older submitted view, and after the authorized recalled view in src/client/components/StudentBuzzerActivity.tsx and tests/unit/client/buzzer-activity-submissions.test.tsx per FR-003, US1/AC3, TC-01 and TC-E04
- [X] T022 Track actual answer-field focus at the round-end transition without treating a recently blurred field as focused. Preserve an intentional move to another control and retain the results-heading transfer when an answer field is still focused. Add a regression that focuses an answer, moves focus to another control and applies round-end before the current blur timeout in src/client/components/StudentBuzzerActivity.tsx and tests/unit/client/buzzer-activity-submissions.test.tsx per FR-004, US2/AC4 and TC-03
- [X] T023 Align student input admission and the Traditional Chinese length message with the existing server rule of 1–2,000 Unicode code points after leading/trailing whitespace is removed. Avoid native input truncation that rejects valid supplementary Unicode characters or counts trimmable whitespace against the limit. Test accepted and over-limit single and batch submissions with supplementary characters, whitespace and line breaks in src/client/components/StudentBuzzerActivity.tsx and tests/unit/client/buzzer-activity-submissions.test.tsx per FR-008, Project Constraints and plan: Security and validation


## Phase 8: Convergence

- [X] T024 CRITICAL Bind student submit and recall completions to the originating page/session, activity and round in src/client/components/StudentBuzzerActivity.tsx. Ignore a response from a retired scope before it can change current answer labels, drafts, focus, messages, busy state or the authorized-view refresh. Add deferred-receipt regressions that switch from an old round to a new activity with the same question number, begin a new draft, then release each old response and verify the new answer stays editable, its draft survives and no obsolete text is persisted. Preserve receipt handling for the same authorized round per Constitution VI, FR-003–FR-005, TC-E05 and plan: Committed answer versus draft
- [X] T025 Use the specified over-length feedback 「每題答案需為 1 到 2,000 個字元。」 in src/client/components/StudentBuzzerActivity.tsx and align the existing single and batch regression assertions in tests/unit/client/buzzer-activity-submissions.test.tsx. Retain the 1–2,000 trimmed Unicode code-point validation from T023 per FR-008, FR-009 and Project Constraints: Input validation
