# Implementation Plan: 003 - 搶答活動

**Branch**: `003-buzzer-activity` (Spec Kit target; no branch hook created a Git branch)  
**Date**: 2026-11-20  
**Spec**: [spec.md](./spec.md)

**Input**: Implement the synchronized preparation, rush, and end experience in the accepted spec. Follow the first two subfeature plans: 001 owns page-bound login identity and auth SSE; 002 owns the current Guided Notes, encrypted local persistence, and serialized note mutations. Extend these boundaries for the activity rather than adding a second account/session stack or independent storage transaction.

## Summary

Extend the existing React/Vite and Express application with a teacher activity console and student group answering view. A successful 002 import confirmation atomically stores the imported note, archives the prior finally ended activity, and creates the new activity in preparation. The server owns phases, shared countdown, answer receipt time, group ranking, deadline arbitration, and result rates. A separate authenticated activity SSE stream sends revision-only notifications; each page fetches a role-scoped current view. Student drafts stay in the original page's `sessionStorage`; submitted answers, accepted-operation outcomes, and activity history stay in the existing encrypted classroom state. After a service restart, running rounds recover paused at the last durable checkpoint and require a new teacher login and explicit continue.

The three activity diagrams were updated to include the 002 import boundary, shared mutation coordinator, encrypted aggregate, event hub, batch ordering, checkpoints, page-scoped drafts, and restart recovery. They remain the primary architecture blueprints for implementation.

## Technical Context

**Language/Version**: TypeScript 5.9; Node.js 24.7 or later.  
**Primary Dependencies**: Existing React 19, Vite 8, Tailwind CSS v4, Express 5, `dotenv`, `tsx`, Vitest 5, React Testing Library, and jsdom. Use Node built-in `node:crypto`, `node:fs/promises`, and server-sent events; no new runtime dependency is planned.  
**Storage**: Extend the current encrypted `data/guided-notes.enc` state to a version-2 classroom aggregate containing the current Guided Notes, current activity, and encrypted archived activities. Reuse `GUIDED_NOTES_ENCRYPTION_KEY`, AES-256-GCM, atomic same-directory replacement, and the existing single-process mutation coordinator. Read the version-1 notes-only payload and upgrade it on the first successful write. Keep student drafts only in the original tab's `sessionStorage`.  
**Testing**: Vitest server, API, client, integration, and storage tests; manual real-browser checks for multi-page SSE, restart recovery, drafts, and the four target viewports. Planned commands: `npm run typecheck`, `npm run test:run`, and `npm run build`. This plan does not execute product tests.  
**Target Platform**: Existing local Node.js/Express application on Windows, with Vite and API bound to loopback. The browser must support the Web Locks API already required by 001. No public hosting or cross-process deployment is introduced.  
**Target Viewports**: 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels at 100% browser zoom.  
**Project Type**: Existing single-repository full-stack web application with shared TypeScript contracts.  
**Performance Goals**: Activity phase/results reach active pages within 1 second. The remaining-time recovery value is 0–5 seconds greater than the remaining time at interruption for an originally running round; an originally paused round retains the exact last saved value. Attempt a durable checkpoint every 4 seconds while running. The authoritative countdown advances at most 5 seconds beyond the most recent committed sample, including during queued, delayed or failed writes. No separate throughput target is needed for the existing teacher and two-group synthetic roster.  
**Constraints**: Keep one Node process and one serialized classroom mutation boundary. Use a separate activity SSE stream rather than changing the purpose of 001's auth stream. Capture server receive time before a submission waits in the queue. A valid, successfully saved teacher pause/end wins at equal receive time. Equal-time student batches are processed by group code. An eligible batch received by the inclusive deadline settles in full before round closure. A multi-answer batch uses one receive time and is applied in displayed question order with a success-count snapshot per entry. Persist accepted operations before acknowledging them. On restart, do not subtract downtime and do not resume automatically. Keep secrets, drafts and decrypted aggregate data out of logs and API responses. During rushing/paused, student views expose only the authenticated group's submitted answers. During ended phases, they expose only published winners, regardless of group.  
**Scale/Scope**: One teacher identity, the existing configured student groups (two groups in the demo roster), one current Guided Notes/activity, multiple non-repeating rounds, and encrypted archived activity records with no history lookup UI. No new group management, grading, database, public deployment, or historical activity screen.

## Constitution Check

*Pre-design gate: all project principles pass against the accepted specification and existing repository conventions.*

- **MVP scope — PASS**: The plan covers preparation, rush, pause, results, teacher returns, final activity ending, restart recovery, and current activity retention only. It excludes history queries, new group management, grading, and unrelated features. Evidence: [spec.md](./spec.md), US1–US3, FR-001–FR-021.
- **Input validation — PASS**: Question selection, duration, text answers, batch shape, activity/round identity, phase, recall, and teacher return actions have explicit valid/invalid behavior. Evidence: [spec.md](./spec.md), Input Validation, EC-01–EC-14, and [API contract](./contracts/buzzer-activity-api.md).
- **Interface language — PASS**: Teacher/student labels, wait state, status, validation and conflict errors are specified in Traditional Chinese and Taiwan usage. Evidence: [spec.md](./spec.md), Project Constraints.
- **Viewport fit and reachable overflow — PASS (design)**: All teacher and student states use the four target viewports; long answers, group lists, and summaries must remain operable in internal regions without page-level scrolling, hiding, or clipping. Evidence: [spec.md](./spec.md), FR-021, SC-007, TC-08, and TC-E10.
- **Sensitive data — PASS**: The plan keeps activity answers encrypted at rest, drafts page-local and never server-persisted, and event payloads free of answer details. Each read is role/group scoped and logs omit secrets and answer text. Evidence: [research.md](./research.md), [data-model.md](./data-model.md), and [contracts/buzzer-activity-api.md](./contracts/buzzer-activity-api.md).
- **Diagram blueprint — PASS**: The component, class and sequence `.puml` files and PNG renders exist. The design follows the updated diagrams' 002 import boundary, shared coordinator, unified encrypted state, role-scoped SSE and views, batch acceptance, checkpointing, and draft lifecycle.
- **Test coverage — PASS (specification)**: TC-01–TC-08 and TC-E01–TC-E14 cover every described feature and edge case, including exact-deadline batch races, finalization/old activity isolation, service restart, draft recovery, ranking, and viewports. The Phase 1 quickstart maps implementation acceptance to those cases.
- **Test reporting — PASS**: [quickstart.md](./quickstart.md) lists the exact planned commands `npm run typecheck`, `npm run test:run`, and `npm run build`, plus manual-browser checks that need a result record.
- **Proportionate complexity — PASS**: The feature reuses the existing process, encrypted store, key, authenticated API and single-process mutation coordination. SSE is already used by 001; no database, new identity provider, separate event broker, or new package is required.

## Project Structure

### Documentation (this feature)

```text
specs/003-buzzer-activity/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── buzzer-activity-api.md
├── checklists/
│   └── requirements.md
└── tasks.md                     # Phase 2 output; not created by speckit-plan
```

### Source Code (repository root)

```text
src/
├── client/
│   ├── api/
│   │   └── buzzer-activity-api.ts       # Role-scoped activity requests and events
│   ├── components/
│   │   ├── TeacherBuzzerActivity.tsx    # Preparation, round detail and summary
│   │   └── StudentBuzzerActivity.tsx    # Wait, answer, and read-only result views
│   ├── pages/
│   │   ├── TeacherPage.tsx              # Integrates current notes and activity controls
│   │   └── StudentPage.tsx              # Integrates group-specific activity views
│   └── buzzer-activity/
│       ├── activity-events.ts           # SSE reconnect and snapshot refresh
│       └── student-drafts.ts            # Page/activity/round scoped sessionStorage
├── server/
│   ├── buzzer-activity/
│   │   ├── buzzer-activity-routes.ts    # Authenticated JSON and EventSource routes
│   │   ├── buzzer-activity-service.ts   # Phases, ranking, rates and activity-use guard
│   │   ├── operation-coordinator.ts    # Receive ordering, batch atomicity and shared writes
│   │   ├── activity-clock.ts            # Shared countdown and durable checkpoints
│   │   └── activity-event-hub.ts        # Revision-only notifications
│   ├── guided-notes/
│   │   ├── guided-notes-service.ts      # Creates activity with successful note import
│   │   └── encrypted-guided-notes-store.ts # Versioned unified classroom state and migration
│   ├── auth/                            # Existing page-bound 001 validation
│   └── app.ts                           # Composes one store, coordinator, and services
└── shared/
    └── buzzer-activity-contracts.ts     # Safe requests, errors and role-scoped view DTOs
data/
└── guided-notes.enc                     # Existing ignored file; now stores encrypted aggregate
tests/
├── unit/
│   ├── client/                          # Teacher/student states and draft lifecycle
│   └── server/                          # Ranking, operation ordering, clock and migration
└── integration/                         # Protected API, import/activity transaction, SSE and restart
```

**Structure Decision**: Keep the existing `src/client`, `src/server`, and `src/shared` boundaries from 001 and the 002 teacher page, store, and session guard. Add a focused `src/server/buzzer-activity` feature module and role-safe shared DTOs. Compose one versioned `ClassroomStateStore` and one mutation coordinator in `src/server/app.ts`; inject both into 002 Guided Notes management and 003 activity service. Evolve the current encrypted store in place so import plus activity creation and activity-use checks can share an atomic commit. Extend the existing teacher/student pages rather than creating a second application shell. Do not add an activity encryption key; `.env.example` and `GUIDED_NOTES_ENCRYPTION_KEY` remain unchanged.

## Activity, Persistence, and Synchronization Decisions

- **Diagram-led boundaries**: `diagrams/buzzer-activity-components.puml` defines the teacher/student interfaces, 001 auth, 002 import, shared coordinator, clock, event hub, page drafts, and encrypted store. `diagrams/buzzer-activity-classes.puml` defines the classroom aggregate, activity/round snapshots, batch/submission records, summary and local-only draft. `diagrams/buzzer-activity-sequence.puml` defines import creation, batch order, phase races, answer return, restart and draft restore. Keep implementation boundaries aligned with these diagrams and review the final code against all three during implementation.
- **Atomic import lifecycle**: Refactor the internal store payload to a versioned aggregate with `guidedNotesState`, `currentActivityId`, and encrypted activity records. Read existing version-1 note-only data without data loss and write version 2 on the next successful mutation. On 002 import confirmation, use the same mutation coordinator to validate the note revision/activity-use state, archive the prior finally ended activity, create the new preparation activity with a question snapshot, save once, and only then return success/publish events. If validation or storage fails, retain the prior note and activity. A final activity end, not an individual round end, releases 002's `ActivityUseGuard`.
- **Session and view boundary**: Reuse 001's exact `X-Page-Id` plus matching `auth_session_<pageId>` cookie for protected JSON requests, and its pageId query rule for EventSource. Derive teacher/student/group from the server session. Teacher snapshots contain detailed current activity state and an opaque phase revision. The student serializer selects a closed field set for each phase: wait state in preparation, selected questions and own answer/status in rushing/paused, and only question winners (answer and group) in either ended phase. Preserve 001's auth SSE for revocation only and add a separate activity SSE hub that emits only activity ID/revision hints.
- **View refresh ordering**: Keep one active current-view GET per authenticated page session. A changed activity ID or view revision, reconnect, or a successful local mutation supersedes an earlier GET. Retire it immediately and coalesce superseding triggers in the same client turn into one replacement. Compare SSE hints with the latest known activity ID and opaque view revision. Repeated hints for that pair, including clock hints, set one pending refresh without canceling the active GET or resetting its deadline. An otherwise current authorized response can render before the pending refresh runs. Mutation receipts report their own outcomes and trigger refresh without replacing the snapshot. Keep controls disabled after reconnect until a fresh authorized view is applied. Allow each active GET 800 ms from dispatch through response-body parsing. On timeout, request transport cancellation and release the logical request slot without waiting for the transport. If a refresh is pending, start one replacement immediately. Otherwise, schedule one retry after 250 ms. A new refresh trigger may consume that retry and start one GET immediately. Preserve the last authorized view and disable mutations with a Traditional Chinese refresh status until a fresh authorized snapshot applies. Ignore data and errors from retired requests, even if cancellation is ineffective. On session change, invalidation or unmount, clear the view, cancel request and retry timers, and ignore old-session completions. SC-001 and SC-006 still use their end-to-end one-second limit.
- **Accepted-operation ordering**: Capture one monotonic server receive timestamp and sequence synchronously at complete-request ingress before asynchronous work. Serialize writes with existing Guided Notes mutations. Seal each timestamp bucket after the clock advances beyond it and its ingress reservations resolve. Release reservations on rejected or abandoned requests. At equal receive time, apply a valid, durably saved pause/end before student batches. Order student batches by authenticated group code ascending and use receive sequence for same-group ties. An invalid or failed control never closes admission. At the inclusive cutoff, settle that entire bucket before applying its timeout, which is bound to the phase revision and active deadline. Teacher phase commands validate the activity, target round when applicable, and `expectedPhaseRevision` inside the queue. Earlier student writes still advance the view revision and do not invalidate the command. A stale phase generation is rejected even after a pause and continue return to the same phase. Validate the request shape and round selection as a whole. For an admitted batch, skip and report question-level conflicts for already submitted or returned answers. Process remaining eligible answers in display order with successive winner and success-count updates. Save the complete eligible subset and all per-item outcomes in one write. When no question is eligible, return a conflict with no write. An identical retry for a committed operation returns its saved receipt without reapplying any item. Conflicting reuse of the same ID returns an error.
- **Ranking and return**: Snapshot a group's success count at each answer's processing point. Rank by snapshot ascending, server receive time ascending, then group code for exact ties. Returned attempts remain visible to teachers and count as answered but are skipped as winners and locked against resubmission. Recalled attempts lose their answer text, count, rank eligibility and rate numerator. A later accepted submission receives a new timestamp/snapshot; existing snapshots are not recalculated.
- **Countdown recovery**: The server owns the live deadline. Persist remaining time at each phase transition and attempt a checkpoint every four seconds. For last committed remaining time `D` in milliseconds, clamp authoritative reads, projections and deadline checks to `max(0, D - 5000)`. If the floor is reached above zero before a fresh sample commits, freeze the countdown and fail new round mutations with `STORAGE_UNAVAILABLE`. Send revision-only refresh hints on successful checkpoint and storage block/recovery so the browser can update its clock floor and status. Retry the checkpoint and resume automatically from the frozen value after a successful save. Rebase the active deadline if the clock was held and ignore callbacks for a superseded deadline. Derive the new floor from the sampled remaining time that actually committed. A queued or failed write grants no additional time budget. A zero floor allows normal inclusive deadline settlement. On service start, load and validate the aggregate, persist recovery to paused at the last committed checkpoint and rotate the phase revision before serving. Already paused rounds retain their exact value. Downtime is excluded, and the teacher must authenticate again through 001 and explicitly continue.
- **Draft lifecycle**: Save draft answer text only in the original page's `sessionStorage`, keyed by locked page ID, activity ID and round ID. Restore after Web Lock/session restoration and a protected check of the same group/activity/round; clear on logout, session replacement, page-ID rotation, activity replacement, or round end. Never include drafts in server state, SSE, logs, or API reads.
- **Validation and failure behavior**: Server-check all question IDs, selection uniqueness, phase, activity/round identity, duration, answer character length, group and status even when the UI already validates them. Start/phase changes, recalls, returns, checkpoint writes and answer batches preserve the previous durable state on error and return stable Traditional Chinese errors. Storage errors fail closed.
- **Viewport and UI**: Extend existing page layouts. Keep teacher question/count/detail and summary panels and student question/answer/result areas within the four 001/002 viewport baselines with keyboard- and mouse-operable internal overflow. Use inert text rendering for prompts and answers. No touch-only behavior is required.
- **Test mapping**: Implement unit tests for ranking, batch order, deadline/tie ordering, rate derivation, storage migration, checkpoint recovery and draft scoping; API/integration tests for role and group isolation, SSE change/resync, import atomicity, 002 use guard, idempotency and failure preservation; real-browser checks for multi-page synchronization, same-page refresh/restart, and all viewports. Record action-to-render latency on every open page for SC-001 and SC-006. Require each stage transition and publicly visible result update within one second. Cover mixed invalid selections, all four 002 write guards using the real activity lifecycle, delayed and failed checkpoints, and phase-specific student payloads. Add mixed-state batch and superseded-view regression tests, including a request that never settles, the timeout replacement, and timer cleanup, and verify a 1-of-2 per-question rate. US1 uses seeded answers and validates lifecycle, recovery and disabled action capabilities. After submission and recall routes exist in US2, repeat rejection cases against those endpoints and assert no durable change. Map each case to the IDs in [spec.md](./spec.md).

## Phase 0: Research

See [research.md](./research.md). It records the local architecture and decisions for 001 authorization/SSE reuse, 002 encrypted storage and mutation coordination, atomic note/activity creation, receive-time batch ordering, checkpoint-based restart recovery, and same-page drafts. No technology-context item remains unresolved.

## Phase 1: Design & Contracts

- [data-model.md](./data-model.md) defines the versioned encrypted classroom aggregate, activity archive/current pointer, question snapshots, round/checkpoint state, idempotent batch operations, submissions, rank snapshots, rates, local drafts, and state transitions.
- [contracts/buzzer-activity-api.md](./contracts/buzzer-activity-api.md) defines role-scoped reads, the revision-only activity event stream, round actions, batch submit/recall, teacher answer return, finalization, error behavior, and integration with 002 import.
- [quickstart.md](./quickstart.md) documents local setup, automated commands, safe synthetic data, end-to-end state/race/restart scenarios, and viewport/browser acceptance without exposing secrets.
- The 002 API contract and store composition change only as needed to commit the new note and preparation activity together and to connect its use guard to the shared coordinator.
- `diagrams/buzzer-activity-{components,classes,sequence}.puml` and corresponding PNG renders are the primary architecture blueprint. Code-to-diagram consistency is an implementation completion gate.

## Post-design Constitution Check

- **MVP scope — PASS**: Phase 1 adds no history screen, group administration, answer grading, or unrelated data flow. Old records are retained without a read route, as required.
- **Input validation — PASS**: The data model and API contract enforce selection, duration, answer, phase, group, operation ID and stale-activity rules with actionable errors.
- **Interface language — PASS**: User-visible contract errors and status surfaces are Traditional Chinese and Taiwan usage.
- **Viewport fit and reachable overflow — PASS (design)**: Plan, quickstart and spec identify the four required sizes and operation of internal overflow; no page-level scrolling or hidden/clipped content is accepted.
- **Sensitive data — PASS**: Submitted answers and archives stay in the authenticated-encrypted aggregate; unsubmitted drafts remain local to one page; SSE contains revision hints only; student DTOs are filtered by phase and authenticated identity/group.
- **Diagram blueprint — PASS**: Updated and rendered component, class and sequence diagrams are linked above and used to define service and persistence responsibilities.
- **Test coverage — PASS (specification)**: Every US and EC-01–EC-14 has a mapped implementation verification path in `quickstart.md`; the plan also requires automated migration/race/access tests and browser viewport checks.
- **Test reporting — PASS**: The exact planned type-check, Vitest and build commands appear in [quickstart.md](./quickstart.md). Product tests are not run during this documentation-only plan phase.
- **Proportionate complexity — PASS**: One encrypted aggregate and one local operation coordinator make import/activity replacement atomic without a database, a second key, cross-process synchronization, or a new messaging service.

## Complexity Tracking

No constitution gates fail; no unjustified complexity exception is required. The shared version-2 aggregate is the smallest design that makes 002's successful import and 003 activity creation one atomic operation while retaining old activity records.

