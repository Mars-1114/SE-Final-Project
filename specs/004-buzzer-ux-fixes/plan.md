# Implementation Plan: 004 - 搶答體驗修正

**Branch**: 004-buzzer-ux-fixes (Spec Kit target; no branch hook created a Git branch)  
**Date**: 2026-11-21  
**Spec**: [spec.md](./spec.md)

**Input**: Extend the accepted 004 requirements using [003-buzzer-activity/plan.md](../003-buzzer-activity/plan.md) as the existing architecture baseline. Keep 001 page-bound identity, 002 encrypted classroom state, and 003's activity service, SSE stream, refresh controller, and local drafts. This plan is an incremental correction to the current application, not a second activity implementation.

## Summary

Make accepted student answers visible from the server-authoritative group view during rushing, pause, and results; preserve editable drafts across background synchronization; and keep the teacher's current phase controls available while long question, submission, and summary content is inspected. Extend the existing student result view DTO with only the authenticated group's submitted or returned answer. Keep answer text out of SSE notifications and submission receipts. Restructure the existing teacher activity workspace into a persistent phase-control area and bounded work regions that use the desktop width.

The updated 003/004 activity diagrams in [diagrams](../../diagrams/) are the primary architecture blueprints. No new service, persistence format, runtime dependency, authentication boundary, or activity lifecycle is needed.

## Technical Context

**Language/Version**: TypeScript 5.9; Node.js 24.7 or later.  
**Primary Dependencies**: Existing React 19, Vite 8, Tailwind CSS v4, Express 5, Vitest 5, React Testing Library, and jsdom. No new runtime or test dependency is planned.  
**Storage**: Reuse the versioned encrypted classroom state in data/guided-notes.enc. Existing activity submissions remain authoritative; unsent drafts remain in the original page's sessionStorage. No storage schema change is planned.  
**Testing**: Existing Vitest client, server, API, and integration suites plus manual real-browser checks for focus, caret/selection, scroll, answer privacy, and the four target viewports for both roles. Planned commands: npm run typecheck, npm run test:run, and npm run build. This plan does not run product tests.\
**Target Platform**: Existing local Node.js/Express application on Windows, with Vite and API bound to loopback; browser pages continue to use the Web Locks and EventSource behavior established by 001 and 003.  
**Target Viewports**: 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels at 100% browser zoom.  
**Project Type**: Existing single-repository full-stack web application with shared TypeScript contracts.  
**Performance Goals**: Show the server-normalized answer and submitted/read-only status within 1 second of the student page receiving a successful per-question receipt, including when the authorized view is delayed. During a 60-second typing session with at least 12 background updates, lose no text, focus, caret/selection, or scroll position. At 1280×720 and 1280×600, keep the current phase's primary controls visible and operable while work regions are scrolled.\
**Constraints**: Keep the 003 phase, ranking, deadline, answer-length, submit/recall/return, and group privacy rules unchanged. Reuse the role-scoped current-view GET and revision-only activity SSE. Do not reload or navigate during synchronization. Do not replace an actively edited field or overwrite a newer local operation with a stale view. Keep all long content reachable in keyboard- and mouse-operable internal regions without page-level scrolling, hiding, or clipping. Add no user input field, secret, activity history screen, scoring rule, or group-management feature.  
**Scale/Scope**: One existing teacher identity, the configured student groups, one current activity, multiple existing rounds, and 20 or more long questions/answers as the teacher-layout stress scenario. No new persistent entity or cross-process coordination is required.

## Constitution Check

*Pre-design gate: all principles pass against the accepted specification and existing 001–003 architecture.*

- **MVP scope — PASS**: The plan covers own-answer visibility, stable background updates, and teacher activity workspace usability only. It preserves 003 activity behavior and adds no scoring, history, or group management. Evidence: [spec.md](./spec.md), US1–US3, FR-001–FR-009, and SC-001–SC-006.
- **Input validation — PASS**: No input is added. Existing answer trim and 1–2,000-character validation, empty-answer message, and locked-answer behavior remain unchanged. Evidence: [spec.md](./spec.md), Project Constraints and FR-008.
- **Interface language — PASS**: New status, result, and control text remains Traditional Chinese using Taiwan usage. Evidence: [spec.md](./spec.md), Project Constraints and FR-009.
- **Viewport fit, reachable overflow, and focus stability — PASS (design)**: All four target viewports, no outer-page scroll, operable internal work regions, persistent desktop phase controls, and in-place background updates are specified. Evidence: [spec.md](./spec.md), FR-004–FR-007, SC-002–SC-005.
- **Sensitive data — PASS**: Only the authenticated group's submitted/returned answer is added to the student result projection. Other submissions remain unavailable; answer text remains absent from events and mutation receipts. Evidence: [spec.md](./spec.md), Project Constraints, FR-001–FR-003, and [contracts/buzzer-activity-ux.md](./contracts/buzzer-activity-ux.md).
- **Diagram blueprint — PASS**: Component, class, and sequence PlantUML sources and PNG renders exist in diagrams/. The viewed diagrams are titled for 003/004 and already define role-scoped own answers, local drafts, in-place synchronization, and teacher work regions. Evidence: buzzer-activity-components.puml/.png, buzzer-activity-classes.puml/.png, and buzzer-activity-sequence.puml/.png.
- **Test coverage — PASS (specification)**: The verification guide maps answer lifecycle, privacy, stale refreshes, focus stability, and viewport cases to TC-01–TC-05 and TC-E01–TC-E07. Implementation must add/adjust automated cases without changing unrelated 003 behavior. Evidence: [spec.md](./spec.md), Verification Plan.
- **Test reporting — PASS**: [quickstart.md](./quickstart.md) records the exact planned commands and manual browser acceptance; an implementation completion report must state exact results.
- **Proportionate complexity — PASS**: Reuse existing DTOs, SSE, refresh controller, sessionStorage drafts, and activity state. The only API change is an additional group-scoped field in the existing current-view response. No new package, endpoint, event channel, or database is justified.

## Project Structure

### Documentation (this feature)

    specs/004-buzzer-ux-fixes/
    ├── plan.md
    ├── research.md
    ├── data-model.md
    ├── quickstart.md
    ├── contracts/
    │   └── buzzer-activity-ux.md
    └── tasks.md                 # Phase 2 output; not created by speckit-plan

### Source Code (repository root)

    src/
    ├── client/
    │   ├── components/
    │   │   ├── StudentBuzzerActivity.tsx    # Separate local drafts from committed answer display
    │   │   └── TeacherBuzzerActivity.tsx    # Persistent controls and bounded work regions
    │   ├── pages/
    │   │   └── TeacherPage.tsx              # Allocate desktop width and responsive regions
    │   └── buzzer-activity/
    │       └── activity-events.ts           # Reuse existing refresh ordering; no polling/reload
    ├── server/
    │   └── buzzer-activity/
    │       └── buzzer-activity-service.ts   # Add own answer to student result projection
    └── shared/
        └── buzzer-activity-contracts.ts     # Extend the student result DTO
    tests/
    └── unit/client/
        ├── buzzer-activity-submissions.test.tsx
        ├── buzzer-activity-refresh.test.tsx
        ├── buzzer-activity-viewport.test.tsx
        └── teacher-buzzer-activity.test.tsx

**Structure Decision**: Keep the existing 001–003 client/server/shared boundaries. Extend the current role-scoped GET projection and the two existing activity components. Refactor the teacher page layout only as required to give the activity workspace usable width and height. Reuse existing refresh, draft, and activity modules; retain the single encrypted classroom aggregate unchanged.

## Synchronization, Answer, and Layout Decisions

- **Diagram-led boundaries**: [buzzer-activity-components.puml](../../diagrams/buzzer-activity-components.puml) defines the teacher and student interfaces, authenticated activity service, revision-only SSE, local page drafts, and encrypted state. [buzzer-activity-classes.puml](../../diagrams/buzzer-activity-classes.puml) distinguishes the persisted submission, role-scoped own-answer view, and local draft. [buzzer-activity-sequence.puml](../../diagrams/buzzer-activity-sequence.puml) specifies post-submit display, background view refresh, answer recall/return, and layout behavior. Keep implementation responsibilities aligned with these diagrams.
- **Committed answer versus draft**: Treat an accepted GroupSubmission in the encrypted classroom state as the source of truth for a sent or returned answer. Render the server's ownAnswer for submitted/returned states; render the page/activity/round-scoped draft for editable or recalled states. For each question confirmed by a successful receipt, lock and display the submitted value with the same leading/trailing whitespace removal as the server and preserve internal line breaks. Use that value until the authorized current view supplies the persisted text. The one-second display budget starts at receipt arrival and does not wait for that view. Preserve rejected or unconfirmed text as an editable draft. Do not clear an accepted answer merely because the mutation receipt lacks answer content.
- **Result visibility**: Extend the existing student result question projection to include ownAnswer only when the authenticated group has a current submitted or returned record for that question. Preserve the existing public winner projection. The server derives the group from the validated session and filters before serialization; a result view never contains other groups' raw submission text, counts, ranks, or receipt details.
- **Background refresh**: Retain the 003 EventSource revision hints and ActivityViewRefreshController ordering, timeout, coalescing, retry, and session teardown. Keep a stable keyed textarea mounted while the round remains editable. Apply incoming state in place, preserve unsent drafts and scroll, and ignore retired or stale responses. On read failure, timeout, or reconnect, retain the last authorized view and show the existing Traditional Chinese recovery message. Keep single-question submit, batch submit, and recall disabled until a fresh authorized view applies, then derive their availability from that view. Do not add five-second page reloads or put answer text in an SSE event or submission receipt.
- **Round-end focus**: Track whether an answer textarea owns focus before the view changes to a result phase. Move focus to a programmatically focusable result heading only when the answer area had focus; preserve the existing focus destination otherwise. Render the authenticated group's submitted or returned answers alongside the public winning answers and groups on the same results page.
- **Teacher workspace**: Keep the activity title/status and current phase's primary action area available outside the long-content scroll path. On desktop, use the available horizontal area for bounded question navigation/selection and the current answer detail or summary. Keep question, answer, and summary overflow in individually labeled, keyboard-focusable internal regions. At 768×1024 and 390×844, stack or reflow these areas while keeping all controls and text reachable. Avoid making the entire activity card one long scroller that carries phase controls out of view.
- **Security and validation**: Display server data from the current session's authorized view. For editable questions, display the same page's scoped draft. A successful per-question receipt carries acceptance status without answer text. When it confirms a question from the student's own submission, the page may display the text sent for that question with leading/trailing whitespace removed and internal line breaks preserved, until the authorized view supplies the persisted text. Server request validation, activity arbitration, privacy filters, account/group derivation, and encrypted writes remain owned by 003. All visible messages remain Traditional Chinese. Render answer and question text as inert text.

## Phase 0: Research

See [research.md](./research.md). Local code, 003 planning artifacts, and the rendered 003/004 diagrams were reviewed. They confirm the existing synchronization and storage boundaries, identify the blank post-submit textarea and missing own-answer result projection, and show that the teacher stage controls currently scroll with long activity content. All technology choices are already established; no technical-context item remains unresolved.

## Phase 1: Design & Contracts

- [data-model.md](./data-model.md) defines existing persisted submissions, the group-scoped student answer projection, page-local editable drafts, and the transient teacher workspace selection; it records that no persistent schema migration is required.
- [contracts/buzzer-activity-ux.md](./contracts/buzzer-activity-ux.md) defines the additive student result-view field and the UI behavior for post-submit rendering, recall/return, background refresh, focus transfer, and teacher work regions.
- [quickstart.md](./quickstart.md) documents existing app setup, planned automated checks, synthetic end-to-end answer lifecycle and sync scenarios, and four-viewport browser validation.
- Existing 003 endpoints, authorization, mutation receipts, revision-only SSE events, and storage format remain the baseline. The one additive response projection stays within the existing current-view route.
- The three 003/004 PlantUML sources and rendered PNGs remain the architecture blueprint. Implementation completion must review code against all three diagrams.

## Post-design Constitution Check

- **MVP scope — PASS**: The artifacts limit work to the three accepted UX problems and do not alter scoring, group rules, activity lifecycle, or history.  
- **Input validation — PASS**: No new user input or validation rule is added; existing 003 constraints are retained.  
- **Interface language — PASS**: Student and teacher messages remain Traditional Chinese and Taiwan usage.  
- **Viewport fit, reachable overflow, and focus stability — PASS (design)**: The four viewport dimensions, persistent teacher controls, internal overflow, no outer scrolling, stable student input, and conditional result-heading focus are covered by the plan and quickstart. Browser confirmation remains an implementation acceptance step.  
- **Sensitive data — PASS**: The new result field is filtered by the authenticated group; event and mutation payloads remain free of answer text.  
- **Diagram blueprint — PASS**: Research and design follow the existing 003/004 component, class, and sequence diagrams and their PNG renders.  
- **Test coverage — PASS (planned)**: The 004 cases include successful submit, recall, return, stale updates, network recovery, phase end, privacy, and long-content layouts.  
- **Test reporting — PASS**: The quickstart lists the exact verification commands and manual cases to report after implementation. No product tests were run for this planning artifact.  
- **Proportionate complexity — PASS**: Existing server state and client modules satisfy the feature; no new infrastructure is introduced.

## Complexity Tracking

No constitution gates fail. The additional result DTO field is required by FR-002 and reuses persisted submissions; the teacher workspace layout is required by FR-006–FR-007. Neither adds a new service or stored data structure.

