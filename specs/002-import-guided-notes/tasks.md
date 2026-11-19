# Tasks: 002 - 題目匯入

**Input**: Design documents from `specs/002-import-guided-notes/`  
**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/guided-notes-api.md`, and `quickstart.md`  
**Test framework**: Vitest (Node server tests; jsdom and React Testing Library client tests); real-browser checks for viewport and Google Sheets acceptance.  
**Organization**: Tasks are grouped by the P1 import story and then the P2 management story. The accepted full feature includes both stories.

**Diagrams**: Keep the PlantUML component, class, and sequence diagrams in `./diagrams/` aligned with implementation and verify them in the final phase.

## Format: `[ID] [P?] [Story] Description`

- **[P]** means the task can proceed in parallel because it edits different files and has no dependency on an incomplete task.
- **[Story]** is required only for user-story tasks and maps to the specification.
- Every task below includes an actionable file path.

---

## Phase 1: Setup

**Purpose**: Prepare secret-free local configuration and protect the new local data files.

- [X] T001 [P] Add empty `GOOGLE_SHEETS_API_KEY` and `GUIDED_NOTES_ENCRYPTION_KEY` entries and their non-secret descriptions to `.env.example`; keep `DEMO_INITIAL_PASSWORD` and do not add usable secret values.
- [X] T002 [P] Ignore `data/guided-notes.enc` and uniquely named `data/guided-notes.enc.*.tmp` files in `.gitignore` so imported material and incomplete write files are never committed.

**Checkpoint**: Local environment variable names are documented without secrets, and the persistent encrypted store is excluded from version control.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Establish shared contracts, teacher-only authorization, injectable route/store boundaries, encrypted singleton persistence, and deterministic synthetic workbook data before either story is implemented.

- [X] T003 [P] Define Guided Notes request, current-note DTO, revision-aware state DTO, flow initialization sequence and flow/preview identifiers, canonical decimal-string question identifiers, source location, format-error, and stable API error types in `src/shared/guided-notes-contracts.ts`; match `contracts/guided-notes-api.md` and do not expose source URLs, answer values, keys, ciphertext, or session internals.
- [X] T004 [P] Extract exact page-cookie selection and active teacher validation into `src/server/auth/require-teacher-session.ts`, then refactor `src/server/auth/auth-routes.ts` to reuse it without changing 001 session behavior or allowing fallback to another page cookie.
- [X] T005 Add guard tests in `tests/unit/server/teacher-session-guard.test.ts` for a valid teacher, a student, missing/malformed/wrong-page cookies, an expired session, a replaced session, and a mismatched page binding; confirm rejected requests cannot reach a Guided Notes handler.
- [X] T006 Create an injectable Guided Notes route/dependency boundary in `src/server/guided-notes/guided-notes-routes.ts` and mount it from `src/server/app.ts`; preserve global `no-store` responses and allow tests to supply temporary storage, source reader, and activity-use guard instances.
- [X] T007 Implement the versioned AES-256-GCM zero-or-one file store in `src/server/guided-notes/encrypted-guided-notes-store.ts`; Base64-decode `GUIDED_NOTES_ENCRYPTION_KEY` to exactly 32 key bytes, use a fresh IV per write, persist the current note or explicit empty state with an opaque revision, use a reserved revision for a missing file, generate a fresh revision per successful mutation, serialize mutations, and replace via a same-directory temporary file without deleting the old file first.
- [X] T008 Add encrypted-store tests in `tests/unit/server/encrypted-guided-notes-store.test.ts` for empty/load/save/reload/delete, fresh IVs, authentication-tag tampering, wrong/malformed key, corrupt envelope, missing-file initialization, concurrent writes, and injected write/sync/replace failures that must preserve the previous record and revision; check a distinct revision for empty → note → empty and persistence across restart (TC-E11, TC-E12; FR-006, FR-014, FR-016, FR-018).
- [X] T009 Create synthetic Sheets API response builders in `tests/unit/server/guided-notes-fixtures.ts` that place complete markers at caller-selected worksheet/row/column coordinates and model sparse rows, merge ranges, formula values that must not be treated as entered text, malformed markers, and multiple worksheets; never encode the supplied workbook's original cell positions as parser assumptions.

**Checkpoint**: Shared types, reusable 001 teacher authorization, route injection, encrypted persistence, and position-independent test fixtures are ready. No story implementation starts before this phase is complete.

---

## Phase 3: User Story 1 — 驗證並匯入 Guided Notes (Priority: P1) 🎯 MVP Slice

**Goal**: Let an authenticated teacher validate a public Google Sheets workbook, preview its name and question count, then save the exact validated snapshot as the only current Guided Notes. A successful reimport replaces the old note; any failure leaves it unchanged.

**Independent Test**: With a temporary encrypted store and injected source reader, validate and confirm a three-question workbook, confirm a second valid workbook completely replaces it, and reject an invalid reimport while preserving the first saved note. In browser acceptance, import the supplied sample and verify its six question/answer pairs without relying on its current positions.

### Tests for User Story 1 (REQUIRED)

- [X] T010 [P] [US1] Add URL and Google Sheets reader unit tests in `tests/unit/server/google-sheets-reader.test.ts` for blank/non-HTTPS/other-host/credential-bearing/malformed links and accepted sharing parameters, exact-host validation before any request, fixed Google Sheets API endpoint/header, public/unreadable/not-found/timeout/transient responses, safe status mapping, and no caller-controlled fetch target (TC-E01, TC-E02; FR-003).
- [X] T011 [P] [US1] Add parser unit tests in `tests/unit/server/marker-parser.test.ts` using `tests/unit/server/guided-notes-fixtures.ts` for empty/general-only/Q-only/A-only workbooks; invalid number/text/boundary/nested/split markers; duplicate, unmatched, and extra Q/A markers; all recoverable actual locations; same-cell multiple tags; underscores/newlines; exact pairing and numeric ordering of 2, 10, 9007199254740992 and 9007199254740993 as decimal strings; sparse/empty worksheets; merge anchors; cross-sheet and nonaligned Q/A positions; and zero dependence on template coordinates (TC-E03–TC-E06, TC-E14; FR-004, FR-005, FR-019; SC-006).
- [X] T012 [P] [US1] Add preview-registry tests in `tests/unit/server/import-preview-registry.test.ts` for teacher-session/page binding, reverse arrival of flow initialization requests, idempotent initialization retry and rejection after disposal, flow rotation, reservation and invalidation of in-flight generations, reverse completion of successive reads, late old-flow disposal, expiry, one-time consumption, and refusal to confirm an obsolete preview (TC-E10, TC-E16; FR-006, FR-021).
- [X] T013 [P] [US1] Add import form tests in `tests/unit/client/guided-notes-import.test.tsx` for link entry, validated title/default name and question count, editable confirmation name, Traditional Chinese source/format errors, serialized confirmation clicks, preserving the current note on failure, and refresh/leave resetting preview and name draft without browser persistence, persisting only the page-local initialization counter across reload, reusing the same sequence for a retry, gating input on the latest flow, ignoring obsolete responses, and requiring revalidation after a stale revision (TC-01, TC-E10, TC-E16; FR-006, FR-009, FR-021).
- [X] T014 [P] [US1] Add import API integration tests in `tests/integration/guided-notes-import.test.ts` for initial save, complete same/different-source replacement, previous-note preservation on source/name/storage failure, snapshot confirmation without rereading a changed or newly private source, duplicate submit handling, correct 001 page-cookie teacher authorization with student/expired/replaced-page rejection including session invalidation during source-read wait, restart persistence, no source mutation, sensitive-response/log redaction and inert question text, dynamic source locations, stale-revision rejection after a same-ID change or an empty → note → empty cycle, delayed old source result after flow rotation/disposal, and a delayed older flow initialization after the newer flow has a preview; assert the newer preview is still confirmable (TC-01, TC-07, TC-08, TC-E09–TC-E12, TC-E14, TC-E16; FR-001–FR-006, FR-008–FR-009, FR-013–FR-019, FR-021; SC-001–SC-002, SC-004–SC-006).

### Implementation for User Story 1

- [X] T015 [P] [US1] Implement strict Google Sheets URL validation and the server-side Sheets API v4 reader in `src/server/guided-notes/google-sheets-reader.ts`; send the restricted `GOOGLE_SHEETS_API_KEY` only in `X-Goog-Api-Key`, use a fixed API host, request title/all worksheets/grid text/merge ranges, normalize source failures, and never log links or returned cell contents.
- [X] T016 [P] [US1] Implement the position-independent marker scanner in `src/server/guided-notes/marker-parser.ts`; scan every returned worksheet cell, calculate current A1 locations from response indices, count a merged anchor once, accept only complete single-cell markers, pair exactly one Q/A per positive non-zero-padded number across the workbook, keep canonical decimal strings for IDs and sort by digit length then lexicographically, and return all recoverable located errors without partial results.
- [X] T017 [P] [US1] Implement the bounded in-memory preview registry in `src/server/guided-notes/import-preview-registry.ts`; atomically compare and retain the highest initialization sequence per active teacher session/page, allow idempotent retries only for an active flow, and issue one active flow per teacher session/page, reserve a generation before each source read, publish only for the current generation, bind the expected revision to the immutable preview, enforce 15-minute expiry and one-time consumption, and dispose only the matching active flow.
- [X] T018 [US1] Implement source validation, preview creation, and confirmation in `src/server/guided-notes/guided-notes-service.ts`; read Google Sheets once, retain the immutable validated snapshot, use the confirmation-time trimmed name, serialize saves through the shared mutation boundary, check the displayed revision before source access and recheck the active session/flow/generation before returning any source-derived result; recheck preview validity and its bound revision, check the activity-use guard, and atomically commit a fresh revision inside the shared mutation coordinator used by future activity-start transitions, and preserve the existing encrypted record on every rejected or failed save.
- [X] T019 [US1] Implement `GET /api/guided-notes/current`, `POST /api/guided-notes/import-previews`, `POST /api/guided-notes/import-previews/{previewId}/confirm`, `POST /api/guided-notes/import-flows`, and `DELETE /api/guided-notes/import-flows/{flowId}` in `src/server/guided-notes/guided-notes-routes.ts`; validate contract fields including `openSequence`, map stale initialization to `409 STALE_IMPORT_FLOW`, and return revision-aware DTOs and stable Traditional Chinese errors.
- [X] T020 [P] [US1] Implement the typed same-origin import/current-note calls in `src/client/api/guided-notes-api.ts`; send `credentials: "same-origin"` and `X-Page-Id`, preserve the 001 page session, and send the page-local sequence for initialization and the flow ID and displayed revision for validation; keep flow/preview IDs and draft names only in component memory.
- [X] T021 [US1] Build accessible link-entry, validation-result, and confirmation components in `src/client/components/ImportGuidedNotesForm.tsx` and `src/client/components/ImportGuidedNotesPreview.tsx`; show source title/question count, allow name correction, display actual worksheet/cell errors, prevent duplicate confirmation, and provide cancel/leave cleanup.
- [X] T022 [US1] Integrate the import flow and current-note success/empty states into `src/client/pages/TeacherPage.tsx` and `src/client/App.tsx`; increment the page-local `openSequence` in `sessionStorage` on each entry or reload and await the latest server-issued flow, discard the local draft and dispose the old flow by ID on leave, ignore obsolete responses, and reload the saved state after success or a stale-revision rejection, and do not display completion-status groups.

**Checkpoint**: US1 can be tested with an injected source and a temporary encrypted store. A teacher can import a valid workbook, reimport to replace it, recover from validation errors without data loss, and cannot resume a discarded preview.

---

## Phase 4: User Story 2 — 命名與刪除教材及部分題目 (Priority: P2)

**Goal**: Let the teacher rename the current note, delete selected questions while preserving their original numbers and paired answer-area metadata, or explicitly delete the whole note.

**Independent Test**: Seed a three-question encrypted current note, rename it, delete one question, reload and verify the other two remain unchanged, then cancel and confirm whole-note deletion to verify the resulting no-note state. Inject both active and inactive activity guards and verify protected actions are rejected or accepted without partial writes.

### Tests for User Story 2 (REQUIRED)

- [X] T023 [P] [US2] Add management API integration tests in `tests/integration/guided-notes-management.test.ts` for list/empty state, full `{ revision, currentNote }` success responses with a fresh revision matching GET after rename, partial delete and delete-to-empty, valid and invalid 1–100 Unicode-character rename, stale same-ID revisions after rename/partial deletion and after replacement/deletion, exact deletion of one of two adjacent large decimal question numbers, no/duplicate/foreign/all/final-question selections, question/answer-area pairing after deletion, rename/overwrite/question/delete-all rejection while active, an activity-start versus mutation race through the shared coordinator, cancel/confirm whole-note deletion, persistence after restart, write failure, no mutation of the source or activity history, and teacher-only page-session access (TC-02–TC-07, TC-E07–TC-E09, TC-E11–TC-E13; FR-001, FR-007, FR-009–FR-018; SC-004–SC-005).
- [X] T024 [P] [US2] Add management UI tests in `tests/unit/client/guided-notes-management.test.tsx` for name editing and its validation messages, question selection and confirmation summary, unchanged numbering, final-question guidance, whole-note confirmation/cancel, empty state, Traditional Chinese activity-use errors, and absence of activity-completion grouping (TC-02–TC-05, TC-E07–TC-E08, TC-E13; FR-007, FR-009–FR-012, FR-017–FR-018).

### Implementation for User Story 2

- [X] T025 [US2] Extend `src/server/guided-notes/guided-notes-service.ts` with rename, selected-question deletion, and whole-note deletion. Inside the shared mutation coordinator, compare `expectedNoteId` and `expectedRevision`, validate a distinct nonempty selection that belongs to the current note and leaves at least one question, and check activity use before committing with a fresh revision. Delete only the selected questions and their paired answer areas. Keep the prior state on rejection or storage failure.
- [X] T026 [US2] Add `PATCH /api/guided-notes/current/name`, `DELETE /api/guided-notes/current/questions`, and `DELETE /api/guided-notes/current` handlers in `src/server/guided-notes/guided-notes-routes.ts`; validate every body, enforce explicit confirmation at the client boundary plus server-side target checks, and return the committed state DTO `{ revision, currentNote }` on success, with the fresh revision and `currentNote: null` on whole-note deletion, or a stable error.
- [X] T027 [P] [US2] Extend `src/client/api/guided-notes-api.ts` with typed rename, delete-selected-questions, and delete-current methods carrying the expected note identity, displayed revision and selected canonical decimal-string question numbers.
- [X] T028 [US2] Build the current-note panel, rename form, question-selection controls, and confirmation dialogs in `src/client/components/GuidedNotesCurrentPanel.tsx`, `src/client/components/RenameGuidedNotesDialog.tsx`, `src/client/components/DeleteQuestionsDialog.tsx`, and `src/client/components/DeleteGuidedNotesDialog.tsx`; capture the displayed revision when opening a mutation form and show note name/count and deletion targets, preserve source question numbers, and make cancel/close actions mutation-free.
- [X] T029 [US2] Integrate current-note management and mutation refresh/error handling into `src/client/pages/TeacherPage.tsx`; show the empty state after whole-note deletion, retain prior UI state on rejected mutations, and block protected UI actions while the server remains authoritative.

**Checkpoint**: With a seeded current note, US2 can be tested independently of the source reader. Renaming, partial deletion, whole-note confirmation, persistence, and active-use protection all work without changing the original Google Sheet.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Complete responsive acceptance, data-handling review, diagram alignment, and final verification for the entire agreed scope.

- [X] T030 Add Guided Notes DOM/layout regression tests in `tests/unit/client/guided-notes-viewport.test.tsx` for import, preview, long question/error regions, management dialogs, empty and active-use states; assert the intended internal overflow regions are present and operable, and cover EC-15/SC-007 at the UI component level.
- [X] T031 [P] Review `src/server/guided-notes/google-sheets-reader.ts`, `src/server/guided-notes/guided-notes-routes.ts`, `src/server/guided-notes/encrypted-guided-notes-store.ts`, and the Guided Notes client components against FR-018; correct URL/API-key handling, secret/content redaction, ciphertext boundaries, and inert rendering, and add any missing regression assertions to `tests/integration/guided-notes-import.test.ts`.
- [ ] T032 After T030 and review fixes from T031 and T033, run the real-browser scenarios in `specs/002-import-guided-notes/quickstart.md`, including the supplied sample, source failures, preview disposal, and management actions. For SC-003, time the valid 100-question import from starting link entry to identifying the saved name and count of 100. Record elapsed seconds and pass/fail against 120 seconds. At all four computer-browser viewports and 100% zoom, verify no page-level scroll and verify mouse and keyboard access to overflow where applicable. Record browser/version and results in `specs/002-import-guided-notes/implementation-report.md`. **Completed:** imported the supplied six-question sample and the user-provided 100-question sheet in Opera GX 138.0.6044.65; final-code SC-003 rerun passed at 37.69 seconds. Invalid-host, missing-sheet, and private-sheet access errors preserved the current note; the malformed sheet showed a scrollable location-based error list and also preserved the note. After T041, reloaded that malformed sheet and confirmed question 1 / 3 hints display `$A1$` / `$A3$` while the saved 100-question note remains. Refreshing discarded a pending preview; rename, one-question deletion, whole-note cancel/confirm, empty state, replacement back to 100 questions, and refresh persistence were observed. At 100% zoom, the saved state was inspected at 390×844, 768×1024, 1280×720, and 1280×600. **Partial after T041/T042:** final-code error states were observed at all four viewports; valid preview was inspected at 1280×600, and management dialogs at 1280×720/600. A question-deletion list was internally scrollable, and mouse scrolling was exercised. **Pending:** complete keyboard and overflow operations, and the full state matrix at every viewport, including active-use and long-question states. See `specs/002-import-guided-notes/implementation-report.md`.
- [X] T033 After T031, compare the final implementation in `src/client/`, `src/server/`, and `src/shared/` with `diagrams/guided-notes-components.puml`, `diagrams/guided-notes-classes.puml`, and `diagrams/guided-notes-sequence.puml`; resolve mismatches and rerender the corresponding PNGs in `diagrams/` with the PlantUML CLI if any diagram source changes.
- [X] T034 Run `npm run typecheck`, `npm run test:run`, and `npm run build` from the repository root; fix failures, rerun any T032 browser cases affected by later fixes (including SC-003 if its flow changed), and retain exact command output/results for `specs/002-import-guided-notes/implementation-report.md`.
- [X] T035 Write `specs/002-import-guided-notes/implementation-report.md` with the exact verification commands/results, TC/EC coverage, final-code browser results, SC-003 elapsed time/pass-fail, and four-viewport results, any unrun checks and why, data-handling review, and final implementation-to-diagram consistency result.

---

## Dependencies & Execution Order

```mermaid
flowchart LR
  Setup["Setup: T001–T002"] --> Foundation["Foundation: T003–T009"]
  Foundation --> US1["US1 P1 import: T010–T022"]
  US1 --> US2["US2 P2 management: T023–T029"]
  US2 --> Polish["Polish: T030–T035"]
  T003["T003 shared contracts"] --> T006["T006 route injection"]
  T004["T004 teacher guard"] --> T005["T005 guard tests"] --> T006
  T003 --> T007["T007 encrypted store"] --> T008["T008 store tests"]
  T003 --> T009["T009 synthetic fixtures"]
  T009 --> T010["T010 reader tests"]
  T009 --> T011["T011 parser tests"]
  T009 --> T014["T014 import API tests"]
  T015["T015 Sheets reader"] --> T018["T018 import service"]
  T016["T016 marker parser"] --> T018
  T017["T017 preview registry"] --> T018
  T007 --> T018
  T018 --> T019["T019 import routes"]
  T020["T020 client API"] --> T021["T021 import components"] --> T022["T022 teacher page"]
  T019 --> T022
  T022 --> T023["T023 management API tests"]
  T022 --> T024["T024 management UI tests"]
  T023 --> T025["T025 management service"] --> T026["T026 management routes"]
  T027["T027 management client API"] --> T028["T028 management components"] --> T029["T029 teacher page integration"]
  T026 --> T029
  T029 --> T030["T030 viewport regression tests"]
  T030 --> T032["T032 browser viewport matrix"]
  T031["T031 data-handling review"] --> T033["T033 diagram consistency"]
  T033 --> T032
  T032 --> T034["T034 type/test/build and affected browser reruns"]
  T034 --> T035["T035 implementation report"]
```

### Phase Dependencies

- **Setup (Phase 1)**: T001 and T002 are independent and can start immediately.
- **Foundational (Phase 2)**: Starts after setup. T003 and T004 are independent; T005 follows T004; T006 follows T003–T005. T007 and T009 can proceed after T003; T008 follows T007. Complete the phase before either story.
- **User Story 1 (Phase 3)**: Tests T010–T014 can be authored in parallel after T009. Reader, parser, preview registry, and client API (T015–T017, T020) edit separate files and can proceed in parallel after the foundation; service T018 waits for reader/parser/registry/store, routes T019 wait for service, UI T021 waits for client API, and page integration T022 waits for routes and UI. TC-01–TC-E16 behavior assigned to US1 must pass before the checkpoint.
- **User Story 2 (Phase 4)**: Begins after US1's current-note and import flow exist. T023 and T024 target separate test files and can proceed in parallel. T025 extends the service; T026 follows it. Client API T027 can proceed in parallel with the service/routes after T020; UI components T028 follow T027, and page integration T029 follows the server routes and components. Tests seed a current note so management behavior is independently verifiable.
- **Polish (Phase 5)**: T030 follows completed UI work. T031 and T033 complete their reviews and fixes in that order. T032 runs after T030 and T033. If T034 changes browser-visible behavior, rerun the affected T032 cases on the final code before T035.

### User Story Dependencies

- **User Story 1 (P1)**: Depends only on Setup and Foundational phases.
- **User Story 2 (P2)**: Uses the singleton store, teacher guard, current-note DTO, and teacher page introduced by the foundation/US1. Its API and UI cases remain independently testable with a seeded encrypted current-note fixture, but the integrated product story follows US1.

### Test Mapping

| Specification case | Required coverage task(s) |
|---|---|
| TC-01 / US1 valid import and complete replacement, including the SC-003 timed 100-question browser run | T013, T014, T032 |
| TC-02 / US2 naming and no completion grouping | T023, T024 |
| TC-03 / US2 partial delete and reimport restores source snapshot | T023, T024 |
| TC-04 / US2 whole-note delete cancel/confirm | T023, T024 |
| TC-05 / US2 activity-use guard | T023 |
| TC-06 / US2 saved state after refresh/login/restart | T008, T023 |
| TC-07 / teacher/student/session replacement isolation | T005, T014, T023 |
| TC-08 / secrets, logs, encryption, inert source text | T008, T014, T031 |
| TC-09 / four viewport UI states | T030, T032 |
| TC-E01–TC-E02 / URL validation, sharing and source failures | T010, T014 |
| TC-E03–TC-E06 / empty, malformed, duplicate, unpaired and valid edge markers, including exact large-number pairing and deletion | T011, T014, T023 |
| TC-E07–TC-E08 / name and selected-question boundaries | T023, T024 |
| TC-E09 / unauthenticated, student, expired/replaced teacher | T005, T014, T023 |
| TC-E10 / confirmation snapshot, duplicate submit, source changes | T012, T013, T014 |
| TC-E11–TC-E12 / persistence, stale revisions (including same-note and empty-state changes), storage and activity races | T008, T014, T023 |
| TC-E13 / active activity rejection and records untouched | T023 |
| TC-E14 / positions moved across rows, columns, and worksheets | T011, T014, T032 |
| TC-E15 / long question/error overflow and operability | T030, T032 |
| TC-E16 / refresh/leave invalidation and out-of-order flow initialization | T012, T013, T014, T032 |

### Parallel Opportunities

- **Setup**: T001 and T002 edit different files.
- **Foundational**: T003 and T004 can proceed independently; after T003, encrypted storage T007 and synthetic fixtures T009 are separate work. T008 follows T007.
- **US1 tests**: T010–T014 are separate test files and can be authored together after the synthetic fixture builder. During implementation, T015–T017 and T020 are separate modules; T018 is the join point.
- **US2**: T023 and T024 can proceed in parallel. Once US1 is complete, T027 client methods can be implemented alongside T025/T026 server mutations because the API contract already exists.
- **Polish**: T030 UI test authoring can run alongside T031 data-handling review in separate files. T033 and T032 follow the review and fixes in order.

## Parallel Examples

### User Story 1

```text
After T009 is complete, author these separate tests in parallel:
Task T010: tests/unit/server/google-sheets-reader.test.ts
Task T011: tests/unit/server/marker-parser.test.ts
Task T012: tests/unit/server/import-preview-registry.test.ts
Task T013: tests/unit/client/guided-notes-import.test.tsx
Task T014: tests/integration/guided-notes-import.test.ts

After the foundation, implement these independent modules in parallel:
Task T015: src/server/guided-notes/google-sheets-reader.ts
Task T016: src/server/guided-notes/marker-parser.ts
Task T017: src/server/guided-notes/import-preview-registry.ts
Task T020: src/client/api/guided-notes-api.ts
```

### User Story 2

```text
After the US1 checkpoint, author these separate tests in parallel:
Task T023: tests/integration/guided-notes-management.test.ts
Task T024: tests/unit/client/guided-notes-management.test.tsx

Once US1 is complete, the client methods and server mutations can proceed in parallel:
Task T025: src/server/guided-notes/guided-notes-service.ts
Task T027: src/client/api/guided-notes-api.ts
```

## Implementation Strategy

### First Delivery Slice (P1 User Story 1)

1. Complete Setup and Foundational phases.
2. Author the US1 tests, then implement the Sheets reader, dynamic parser, preview lifecycle, encrypted snapshot confirmation, API, and import UI.
3. Stop at the US1 checkpoint to verify a valid import, complete replacement, and failure preservation using synthetic sources; then verify the supplied sample in the browser.

### Complete Agreed Feature

4. Implement US2 management operations and verify them against a seeded current note, including all name/selection/activity boundaries.
5. Complete the viewport test preparation, data-handling review and PlantUML review. Then run the quickstart browser scenarios, typecheck, complete Vitest suite and build. Rerun any browser cases affected by later fixes.
6. Record exact results and any unrun checks in `implementation-report.md`. US1 is the first demonstrable increment; the full accepted 002 scope includes US2.

## Notes

- All 35 task rows use `- [ ] T### [P?] [US1/US2?] description with a concrete path`; setup, foundational, and polish tasks intentionally omit story labels.
- `[P]` appears only where the task edits a separate file and has no incomplete prerequisite.
- Every Verification Plan case TC-01–TC-09 and TC-E01–TC-E16 is mapped above to one or more test or browser acceptance tasks.
- Planned automated commands are `npm run typecheck`, `npm run test:run`, and `npm run build`; they are implementation tasks, not executed while generating this task list.

## Phase 6: Convergence

- [X] T036 CRITICAL: Fix marker delimiter parsing in `src/server/guided-notes/marker-parser.ts` so indexes use consistent string units, valid non-BMP question text is preserved, and malformed or nested Q/A markers are rejected. Add located-error and successful-import regressions in `tests/unit/server/marker-parser.test.ts` and `tests/integration/guided-notes-import.test.ts`, including preserving the original note on rejection, per FR-004, FR-005, FR-006, TC-E04, TC-E06 and Constitution II (contradicts)
- [X] T037 CRITICAL: Fix import confirmation in `src/server/guided-notes/guided-notes-service.ts` and `src/server/guided-notes/import-preview-registry.ts` so an obsolete preview at acceptance cannot write, an accepted successful write returns its committed state even if the preview expires or is superseded during I/O, and a failed write preserves the prior note and revision. Add deterministic expiry and supersession tests with delayed persistence in `tests/integration/guided-notes-import.test.ts` per FR-006, FR-016, FR-021, TC-E10 and TC-E12 (contradicts)
- [X] T038 Request and model grid column offsets in `src/server/guided-notes/google-sheets-reader.ts` and use both row and column offsets in `src/server/guided-notes/marker-parser.ts` for merge-anchor checks, stored Q/A locations, and validation errors. Add a regression for a grid starting at row 4, column E in `tests/unit/server/google-sheets-reader.test.ts` and `tests/unit/server/marker-parser.test.ts`, per FR-005, FR-019, TC-E14 and plan: dynamic marker scan (partial)
- [ ] T039 After T036–T038, finish the outstanding real-browser acceptance from T032 and `specs/002-import-guided-notes/quickstart.md`: verify each specified page state at all four computer viewports at 100% zoom, including long questions and located errors, with mouse and keyboard reachability and no outer scrolling or clipping. Use isolated synthetic fixtures for the transient source failure and active-use scenarios. Rerun affected browser cases on the final code, including SC-003 if the timed path changed, and record evidence in `specs/002-import-guided-notes/implementation-report.md`, per FR-003, FR-017, FR-020, SC-007, TC-09, TC-E02, TC-E13, TC-E15 and Constitution VI (partial). **Partial:** after T041/T042, observed final-code error states at 390×844, 768×1024, 1280×720, and 1280×600; valid preview at 1280×600; rename/delete dialogs and internally scrollable question-deletion state at 1280×720/600. The 100-question import succeeded in 37.69 seconds. Still pending: long-question fixture, synthetic transient-source and active-use browser fixtures, and keyboard/overflow checks across every state and viewport.
- [X] T040 Verify encrypted-file replace-over-existing and preserve-prior-state-on-failure using `tests/unit/server/encrypted-guided-notes-store.test.ts` on the target Windows platform. Record platform, command and result in `specs/002-import-guided-notes/implementation-report.md`, per FR-014, FR-016, TC-E11, TC-E12 and plan: encrypted persistence. **Completed:** Windows 11 x64 passed 1 file / 10 tests.

## Phase 7: Convergence

- [X] T041 CRITICAL: Finish T036 in `src/server/guided-notes/marker-parser.ts`: detect Q/A token starts without letting dollar signs in surrounding plain text consume a valid opening delimiter, and reject a complete-looking outer question that contains a nested marker. Add unit and integration regressions for a nested Q marker with a matching outer A marker, plus a valid Q marker preceded by ordinary currency text in the same cell. Check the actual error location and leave the saved note unchanged on rejection, per FR-004, FR-005, FR-006, Format Rules 3, 5, 6, TC-E04, TC-E06 and Constitution II (contradicts). **Completed:** malformed nested question with matching A1/A2 is rejected at its real cell, and the prior saved note remains unchanged; a valid Q after `$5` is imported successfully.
- [X] T042 CRITICAL: In `src/server/guided-notes/guided-notes-service.ts`, recheck the teacher session after the final awaited state read and immediately before accepting import or starting a management write. Preserve the successful result for a write already accepted while authorized. Add deterministic import and management integration regressions in `tests/integration/guided-notes-import.test.ts` and `tests/integration/guided-notes-management.test.ts` for session expiry or replacement during that read; verify rejection and no change to the note/revision, per FR-001, FR-015, TC-07, TC-E09 and plan: authentication boundary (contradicts). **Completed:** replacement during the final read rejects import confirmation and rename with `SESSION_REPLACED`; neither operation saves or changes the note/revision.
- [ ] T043 Close the remaining `T032`/`T039` browser evidence on the final code after T041 and T042. Record all specified states and mouse/keyboard reachability for all four computer viewports at 100% zoom, including long question/error lists, dialogs, empty state, and active-use protection. Use isolated synthetic source-failure and active-use fixtures. Rerun affected flows including the SC-003 timing if its path changed. Record results and any actual blockers in `specs/002-import-guided-notes/implementation-report.md`, per FR-003, FR-017, FR-020, SC-007, TC-09, TC-E02, TC-E13, TC-E15 and Constitution VI (partial). **Partial:** user login is now available; final-code error suggestions and 100-question reimport have been rechecked. Error states were inspected at all four viewport sizes; preview and management dialogs were inspected at 1280×600/720. Remaining matrix items are listed in the implementation report.
- [X] T044 Waived per user direction: macOS and Linux compatibility verification is out of scope; Windows is the supported target for this feature. The Windows encrypted-store replacement and failure-preservation run is recorded under T040 and in `specs/002-import-guided-notes/implementation-report.md`.
