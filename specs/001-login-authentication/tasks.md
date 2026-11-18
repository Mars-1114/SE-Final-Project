# Tasks: 登入驗證

**Input**: Design documents from `/specs/001-login-authentication/`  
**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/auth-api.md`, and `quickstart.md`  
**Test framework**: Vitest (Node for server tests; jsdom and React Testing Library for client tests)  
**Organization**: Tasks are ordered by the single P1 user story so the MVP can be implemented and verified as one increment.

## Phase 1: Setup

**Purpose**: Initialize the full-stack TypeScript project and its requested local toolchain.

- [X] T001 Initialize root package and scripts in `package.json` and generate `package-lock.json` with React, Express, Vite, TypeScript, Tailwind CSS v4, Vitest, and the planned development/test dependencies; define `dev`, `api:dev`, `seed:demo`, `typecheck`, `test:run`, and `build` scripts.
- [X] T002 [P] Configure Vite, TypeScript, React, Tailwind, localhost proxy, HTML entry, and global stylesheet in `vite.config.ts`, `tsconfig.json`, `tsconfig.server.json`, `index.html`, `src/client/main.tsx`, and `src/client/styles.css`.
- [X] T003 [P] Add `.gitignore` rules for `.env.local`, `data/accounts.json`, and temporary seed files, and add a secret-free `.env.example` documenting `DEMO_INITIAL_PASSWORD` in `.gitignore` and `.env.example`.
- [X] T004 [P] Configure Vitest Node/jsdom environments and shared setup in `vitest.config.ts` and `tests/setup.ts`.

**Checkpoint**: Root scripts and client/server/test configuration exist; local runtime hosts are loopback-only.

---

## Phase 2: Foundational

**Purpose**: Complete the shared types, account-file access, and server shell required before implementing login behavior.

- [X] T005 [P] Define shared role, account, collision-resolved page-binding, safe identity DTO, login request, and API error types in `src/shared/auth-contracts.ts`.
- [X] T006 Implement the JSON account loader and schema checks in `src/server/accounts/account-store.ts`; validate unique IDs, supported roles, exactly one teacher, and required student group assignments without returning `passwordHash` to callers outside the server.
- [X] T007 [P] Create the Express app and Node entry point in `src/server/app.ts` and `src/server/index.ts`; load `.env.local`, bind the API to `127.0.0.1:3001`, set a small JSON request-body limit, and ensure authentication request bodies are never logged.

**Checkpoint**: Shared API types, validated server-only account loading, and a loopback Express app are ready. User-story work can begin.

---

## Phase 3: User Story 1 — 以帳號登入並進入對應身分介面 (Priority: P1)

**Goal**: Let the fixed teacher and student accounts log in, select the correct Traditional Chinese role interface, persist account data in JSON, preserve valid sessions through refresh, and revoke older sessions for the same teacher or student group.

**Independent Test**: Start the API and Vite app on localhost, initialize the five-record test roster once, and use the quickstart scenarios to verify teacher/student identity, group assignment, field and credential errors, session refresh/replacement, concurrency, roster persistence after an API restart, and TC-15 at all four target viewports and six UI states.

### Tests for User Story 1 (REQUIRED)

- [X] T008 [P] [US1] Add React form, role-view, and Web Locks page-identity tests in `tests/unit/client/login.test.tsx` and `tests/unit/client/page-id.test.ts` with a mocked exclusive LockManager and competing document instances for TC-01/TC-02 role display, TC-06/TC-07 blank-field messages, TC-12 copied `sessionStorage` collision resolution followed by a mocked session-recovery `401 Unauthorized` for the fresh page ID, showing the login view without reusing another page’s identity or changing the original page’s authenticated state, TC-13 page resume and lock reacquisition, fail-closed behavior/message, masked password entry, and Traditional Chinese labels/errors.
- [X] T009 [P] [US1] Add password-hasher, JSON account, and seeder tests in `tests/unit/server/accounts-and-passwords.test.ts` for TC-08/TC-11: valid and invalid hashes, unique salts, five fixed IDs, one teacher, two students per group, no plaintext password in JSON, fail-if-file-exists behavior, and records surviving a second store load. Generate test passwords in memory or set them in the test process environment; never hard-code or print them.
- [X] T010 [P] [US1] Add active-session registry tests in `tests/unit/server/session-registry.test.ts` for TC-03/TC-05/TC-09/TC-10: same-key replacement, unrelated groups remaining active, failed login making no registry change, concurrent accepted replacements leaving one active session, page-ID mismatch rejection, eight-hour expiry, and revoke/expiry event delivery to the matching stream.
- [X] T011 [P] [US1] Add API integration tests in `tests/integration/auth-api.test.ts` using a temporary account JSON file and an ephemeral Express port for TC-01–TC-14: use one shared cookie jar for teacher/G01/G02 pages, apply distinct-page Set-Cookie responses in reversed arrival order for both different-key and same-key logins, verify independent restore and SSE reconnect, exact page-named cookie selection with no fallback, invalid/duplicate cookie selection rejection, preservation of other-page cookies and all cookies on failed login, and login contract, role/group DTOs, cookie refresh, both empty-field errors, shared unknown-ID/wrong-password error, failed takeover, old-tab rejection after replacement, concurrent login, TC-12 session-recovery `401 Unauthorized` after duplicate/resume rotates to a fresh page ID with no matching cookie (no fallback, cookie changes, or loss of the original page’s valid session), `409 SESSION_REPLACED` for a recognized session that is replaced or whose stored page binding mismatches the selected page, SSE revoke/expiry events, safe responses/logging, and persistence after rebuilding the app around the same JSON file. Generate test passwords at runtime or inject them into the test process; never hard-code or print them.

### Implementation for User Story 1

- [X] T012 [P] [US1] Implement asynchronous Node `crypto` Argon2id hash creation and verification with tagged parameters, a unique 16-byte salt, and fixed-length digest comparison in `src/server/auth/password-hasher.ts`.
- [X] T013 [US1] Define the synthetic roster and implement `seed:demo` in `src/server/accounts/demo-roster.ts` and `scripts/seed-demo-accounts.ts`; create `T001`, `S001`/`S002` in `G01`, and `S003`/`S004` in `G02`, read `DEMO_INITIAL_PASSWORD` only from `.env.local`, hash separately per account, write `data/accounts.json` once, and abort without overwriting an existing file.
- [X] T014 [P] [US1] Implement the in-memory active-session registry in `src/server/sessions/session-registry.ts` with teacher-account/student-group login keys, cryptographically random session IDs, per-tab page-ID binding, eight-hour expiry, and one synchronous replacement operation that revokes the previous same-key session.
- [X] T015 [US1] Implement credential validation and authentication orchestration in `src/server/auth/auth-service.ts`; trim only account IDs, preserve password characters, return the same generic error for unknown IDs and wrong passwords, and call session replacement only after successful verification.
- [X] T016 [US1] Implement `POST /api/auth/login`, `GET /api/auth/session`, and `GET /api/auth/events` in `src/server/auth/auth-routes.ts` and mount them from `src/server/app.ts`; follow `contracts/auth-api.md`, set `auth_session_<pageId>` as a host-only HttpOnly SameSite cookie, select only the cookie named for the canonical UUID page ID (header for session/protected requests, query for SSE), reject invalid/ambiguous selectors with the contract error, never fall back to another cookie, preserve cookies on failures, never emit cross-page cookie cleanup headers, enforce page binding, restore only a matching active identity, send SSE revoke/expiry events, and reject replaced/expired sessions without leaking account data.
- [X] T017 [P] [US1] Implement the typed same-origin auth client and `PageIdentityManager` in `src/client/api/auth-api.ts` and `src/client/auth/page-id.ts`; acquire and hold an exclusive Web Lock for the `sessionStorage` page ID before auth calls, rotate to a fresh ID and retry up to three times on contention, release on `pagehide`, reacquire before session restoration after `pageshow`, and fail closed if Web Locks is unavailable or acquisition fails. Keep the session ID out of JavaScript storage and send `credentials: "same-origin"` plus `X-Page-Id` where required.
- [X] T018 [US1] Implement the accessible login form in `src/client/components/LoginForm.tsx` with required account/password validation, masked password input, pending/error states that serialize login submissions within the page, contract messages, and Tailwind CSS classes.
- [X] T019 [US1] Implement session restoration, authenticated `EventSource` lifecycle, page lifecycle gating, and role selection in `src/client/App.tsx`, `src/client/pages/TeacherPage.tsx`, and `src/client/pages/StudentPage.tsx`; render the assigned group for students, disable authenticated UI/actions and close the stream on `pagehide`, reacquire the page-ID lock and revalidate before restoring after `pageshow` or visibility resume, return only the replaced/expired page to login, and revalidate after an unexpected stream disconnect.

**Checkpoint**: TC-01–TC-14 pass for the original login flow. Phase 6 verifies TC-15 at the four target viewports.

---

## Phase 4: Polish & Cross-Cutting Concerns

**Purpose**: Document local use and complete the repository-wide checks required by the plan and Constitution.

- [X] T020 [P] Document prerequisites, localhost commands, one-time seeding, fixed IDs/groups, and session restart behavior in `README.md`, linking to `specs/001-login-authentication/quickstart.md`.
- [X] T021 Run `npm run typecheck`, `npm run test:run`, `npm run build`, and the manual scenarios in `specs/001-login-authentication/quickstart.md`, including TC-14 in real tabs sharing one browser profile with teacher/G01/G02 refresh, background resume, and SSE reconnect; fix failures and record exact commands/results in the implementation completion report.
- [X] T022 Compare `src/client/`, `src/server/`, and `src/shared/` with `diagrams/login-components.puml`, `diagrams/login-classes.puml`, and `diagrams/login-sequence.puml`; resolve mismatches, update the PlantUML sources if needed, and regenerate the corresponding PNG diagrams in `diagrams/`.

---

## Dependencies & Execution Order

```mermaid
flowchart LR
  Setup["Setup: T001–T004"] --> Foundation["Foundation: T005–T007"]
  Foundation --> US1["US1: T008–T019"]
  US1 --> Polish["Polish: T020–T022"]
  Polish --> Convergence["Convergence: T023–T026"]
  Convergence --> Viewport["US1 viewport fit: T027–T029"]
  Viewport --> Final["Final polish: T030–T031"]
  T005["T005 shared types"] --> T006["T006 JSON account loader"]
  T006 --> T013["T013 fixed roster seeder"]
  T012["T012 password hashing"] --> T013
  T012 --> T015["T015 auth service"]
  T014["T014 session registry"] --> T015
  T013 --> T015
  T015 --> T016["T016 API routes"]
  T017["T017 client API/page ID"] --> T018["T018 login form"]
  T016 --> T019["T019 app and role views"]
  T018 --> T019
  T021["T021 checks and quickstart"] --> T022["T022 diagram consistency"]
  T027["T027 viewport regression test"] --> T029["T029 browser viewport matrix"]
  T028["T028 viewport layout implementation"] --> T029
  T029 --> T030["T030 final diagram consistency"]
  T030 --> T031["T031 final regression checks"]
```

### Phase Dependencies

- **Setup (Phase 1)**: T001 first; then T002–T004 can proceed in parallel. No feature implementation precedes setup.
- **Foundational (Phase 2)**: Starts after setup. T005 and T007 can proceed in parallel; T006 depends on T005. This phase blocks the user story.
- **User Story 1 (Phase 3)**: Starts after Phase 2. T008–T011 can be authored in parallel. Implementation foundations T012, T014, and T017 can proceed in parallel; T013 depends on T006 and T012; T015 depends on T006 and T012–T014; T016 depends on T015; T018 depends on T017; T019 depends on T016–T018.
- **Polish (Phase 4)**: Starts after the user-story checkpoint. T020 may proceed alongside implementation review. T021 runs the documented checks after all code is ready; T022 checks the diagrams for the original implementation.
- **Convergence (Phase 5)**: T023–T026 record and close the previously identified gaps; these completed tasks precede the viewport follow-up.
- **User Story 1 viewport follow-up (Phase 6)**: T027 and T028 can proceed in parallel. T029 depends on both and performs the real-browser TC-15 matrix. **Final Polish (Phase 7)**: T030 follows TC-15 and checks the final implementation against all PlantUML diagrams, updating and rendering them if needed. T031 follows T030 and records the final typecheck, test, and build results.

### User Story Dependencies

- **US1 (P1)**: Depends only on the setup and foundational phases. There are no other user stories or cross-story dependencies.

### Test Mapping

| Spec case / requirement | Required coverage task(s) |
|---|---|
| TC-01 / FR-001, FR-004 — teacher identity and interface | T008, T011 |
| TC-02 / FR-001, FR-002, FR-004 — student role and assigned group | T008, T011 |
| TC-03 / FR-005, FR-006 — successful same-key replacement | T010, T011 |
| TC-04 / FR-007 — refresh restores valid identity | T011 |
| TC-05 / FR-008, EC-06 — failed login does not replace active session | T010, T011 |
| TC-06 / EC-01, FR-003 — blank account | T008, T011 |
| TC-07 / EC-02, FR-003 — blank password | T008, T011 |
| TC-08 / EC-03, FR-004 — unknown ID and wrong password share error | T009, T011 |
| TC-09 / EC-04, FR-005 — near-simultaneous login | T010, T011 |
| TC-10 / EC-05, FR-006 — stale tab refresh/action is rejected | T010, T011 |
| TC-11 / FR-009–FR-011 — hashed fixed roster persists | T009, T011 |
| TC-12 / EC-07, FR-006 — copied page-ID collision rotates the ID; missing page cookie returns 401 without affecting the original page | T008, T011, T017 |
| TC-13 / EC-08, FR-006, FR-007 — resumed page reacquires lock and revalidates before access | T008, T011, T017, T019 |
| TC-14 / EC-09, FR-005, FR-007, FR-012 — shared-browser cookie isolation and reversed response order | T011, T016, T018, T019, T021 |
| TC-15 / EC-10, FR-013, SC-006 — four target viewports, six UI states, no page-level scrolling, and fully reachable operable internal overflow | T027–T029 |

### Parallel Opportunities

- After T001, T002, T003, and T004 work on separate configuration files and can proceed in parallel.
- After T005, T006 (account loader) and T007 (server shell) can be worked in parallel.
- After foundational work, T008, T009, T010, and T011 target separate test files and can be authored in parallel.
- During implementation, T012 (password hashing), T014 (session registry), and T017 (client API/page ID) target separate files and can proceed in parallel. T013 follows T012; T015 follows the server foundations; T018 follows T017.
- For the viewport follow-up, T027 (Vitest UI semantics regression coverage) and T028 (viewport-constrained layout implementation) target separate files and can proceed in parallel; T029 requires both.

## Parallel Example: User Story 1

```text
After Phase 2 is complete, assign these independent test files in parallel:
Task T008: tests/unit/client/login.test.tsx
Task T009: tests/unit/server/accounts-and-passwords.test.ts
Task T010: tests/unit/server/session-registry.test.ts
Task T011: tests/integration/auth-api.test.ts

After shared types are available, build these independent implementation units in parallel:
Task T012: src/server/auth/password-hasher.ts
Task T014: src/server/sessions/session-registry.ts
Task T017: src/client/api/auth-api.ts and src/client/auth/page-id.ts
```

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 setup and Phase 2 foundation.
2. Author the US1 test tasks, then implement the account seeder, Argon2id verifier, session registry, API, and React login/role views.
3. Verify TC-01–TC-15 and the quickstart scenarios, including the browser matrix of four viewport sizes and six UI states. After the P1 checkpoint passes, continue to T030 and T031 in step 4.
4. Complete the final diagram consistency review (T030), then rerun the typecheck, full test suite, and build and record the results (T031).

### Incremental Delivery

The specification contains one user story, so the MVP and complete product scope are the same P1 login journey. Account administration, password reset, group management, and quiz behavior remain outside this task list.

## Notes

- All task rows use the required `- [ ] T### [P?] [US1?] description with file path` format; setup, foundational, and polish tasks intentionally omit a story label.
- `[P]` is reserved for tasks in separate files that can proceed without incomplete dependencies.
- Test tasks map to every TC-01–TC-15 case, including all ten identified edge cases; TC-15 combines a DOM/accessibility regression test with real-browser viewport acceptance.
- The local shared test password is supplied through `.env.local`; it must never be committed, printed, or logged.


## Phase 5: Convergence

**Assessment**: 2026-11-17. Findings F1–F4 compare the current implementation with the accepted artifacts. Existing task completion markers remain unchanged; the tasks below close the observed gaps. Execute T023–T024 before final completion, make the regression tests in T024 cover the lifecycle fix in T025, and repeat type/test/build checks after T026.

- [X] T023 CRITICAL — Replace the non-technical English slogans `CLASSROOM ACCESS` and `LEARN TOGETHER` in `src/client/App.tsx` with Traditional Chinese and Taiwan usage; inspect rendered login, checking, blocked, teacher, and student states for other untranslated interface text, and extend `tests/unit/client/login.test.tsx` to verify the corrected labels per Constitution II; spec: Interface language; T008, T019 (contradicts).
- [X] T024 CRITICAL — Complete client acceptance coverage by mounting App in `tests/unit/client/login.test.tsx` with controlled Web Locks, fetch responses, EventSource, and page lifecycle events: TC-12 must rotate a copied ID, handle session-recovery 401 by rendering login without reusing another page’s identity, and preserve the original page; TC-13 must hide authenticated UI and prevent auth requests until the lock is held and recovery succeeds after pageshow/visibility resume, including lock contention and fail-closed messaging. Extend `tests/unit/client/page-id.test.ts` to test release/reacquisition on the same manager instance and a delayed lock grant after pagehide; verify revoke/expiry and disconnect handling in App. Generate any test passwords at runtime, map assertions to the TC IDs, and record exact test commands/results per Constitution IV; TC-12, TC-13; EC-07, EC-08; T008, T019 (partial).
- [X] T025 Cancel or invalidate pending page identity acquisition when a page leaves in `src/client/auth/page-id.ts`; immediately release any lock granted to an invalidated acquisition and never mark that acquisition as owned. In `src/client/App.tsx`, check the lifecycle generation and current lock ownership after acquisition and before session-recovery calls, and ignore stale login callbacks after pagehide so they cannot restart recovery or restore authenticated UI. Preserve refresh/resume recovery and prove with the T024 regression cases that a pending acquisition followed by pagehide cannot retain a lock or send a recovery request until a new active-page acquisition begins per EC-08; TC-13; plan: page lifecycle gating; T017, T019 (contradicts).
- [X] T026 Align the TypeScript dependency in `package.json` and `package-lock.json` with the planned TypeScript 5.x toolchain; resolve any resulting configuration/type incompatibilities without changing accepted application behavior. Run `npm run typecheck`, `npm run test:run`, and `npm run build`, repeat the affected browser acceptance scenarios in `specs/001-login-authentication/quickstart.md`, and report exact results or explicit reasons a check could not run per plan: Language/Version and Testing; T001, T021 (contradicts).

## Phase 6: User Story 1 — Viewport Fit Follow-up (Priority: P1)

**Goal**: Apply Constitution VI to the login, status, and role interfaces so each specified viewport has no page-level scrolling and any overflow remains fully reachable through an operable internal region.

**Independent Test**: Run the viewport regression tests, then follow quickstart TC-15 at 100% zoom for 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels across login, validation/error, checking, blocked, teacher, and student states. Verify document scroll dimensions against the viewport and operate internal overflow with applicable pointer, touch, and keyboard controls; record browser and per-state results.

### Tests for User Story 1 Viewport Fit (REQUIRED)

- [X] T027 [P] [US1] Add Vitest/React Testing Library regression cases in `tests/unit/client/viewport-layout.test.tsx` for TC-15/FR-013/EC-10/SC-006, covering login, validation/error, checking, blocked, teacher, and student states. Submit the login form with a required field empty and verify the validation message and form controls remain accessible within the internal content region. For all states, assert that each internal overflow region has an accessible name and can receive keyboard focus, and that expected labels and controls remain accessible. T029 verifies physical reachability in a real browser.

### Implementation for User Story 1 Viewport Fit

- [X] T028 [P] [US1] Constrain the outer page shell to the viewport and route excess content through a keyboard-operable internal overflow region in `src/client/App.tsx`, `src/client/styles.css`, `src/client/components/LoginForm.tsx`, `src/client/pages/TeacherPage.tsx`, and `src/client/pages/StudentPage.tsx`; preserve all content and controls without hiding or clipping them at the four specified viewport sizes.
- [X] T029 [US1] Execute the real-browser TC-15 matrix in `specs/001-login-authentication/quickstart.md` for all four target viewport sizes and six UI states, verify no horizontal or vertical document scrolling and fully operable internal overflow, and record browser/version plus each viewport/state result in `specs/001-login-authentication/implementation-report.md`.

**Checkpoint**: TC-15 passes at each specified viewport and UI state; all content remains reachable without page-level scrolling, hiding, or clipping.

## Phase 7: Final Polish & Cross-Cutting Concerns

**Purpose**: Validate the final implementation after the viewport changes against the architecture blueprints and rerun the regression checks.

- [X] T030 Compare the final `src/client/`, `src/server/`, and `src/shared/` implementation with `diagrams/login-components.puml`, `diagrams/login-classes.puml`, and `diagrams/login-sequence.puml`; resolve mismatches, update the PlantUML sources if needed, and regenerate the corresponding PNG diagrams in `diagrams/`.

- [X] T031 After T030, run `npm run typecheck`, `npm run test:run`, and `npm run build` from the repository root. Fix failures and rerun the affected checks. Record the exact commands, results, and any reason a check could not run in `specs/001-login-authentication/implementation-report.md`. Require all three checks to pass before marking the viewport follow-up complete.

## Phase 8: Convergence

- [X] T032 CRITICAL: Keep the “本機安全登入” header text visible and reachable at 390×844 in `src/client/App.tsx`, using responsive wrapping or the existing internal scroll region as needed. Extend `tests/unit/client/viewport-layout.test.tsx` to cover the label and verify actual visibility and reachability in the TC-15 real-browser matrix after adjusting the layout. Preserve zero document scrolling and rerun the T031 checks per Constitution VI, FR-013, EC-10, SC-006, TC-15, and T028–T031 (contradicts).
- [X] T033 Record the exact Firefox and Opera GX versions used for TC-15 in `specs/001-login-authentication/implementation-report.md`. If the original versions cannot be verified, record the actual versions during the T032 browser rerun and associate the new viewport and state results with those versions per T029 and TC-15 (partial).

## Phase 9: Convergence

- [ ] T034 Complete and document TC-15 verification on the post-T032 layout. Retain the existing 390×844 evidence for header visibility and document scroll, then verify any unrecorded checks at 390×844 and the remaining 768×1024, 1280×720, and 1280×600 viewports across login, validation/error, checking, blocked, teacher, and student states in Firefox and Opera GX. At 100% zoom, confirm the header label is reachable, the outer document does not scroll, and internal overflow is operable by applicable inputs without clipping. Record actual browser versions and each viewport/state result in `specs/001-login-authentication/implementation-report.md`, distinguishing post-fix results from the original matrix, per T029, T032, TC-15, and SC-006 (partial).
