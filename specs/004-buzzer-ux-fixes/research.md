# Research: 004 - 搶答體驗修正

This research uses the existing 003 implementation and plan as the starting point, as requested. The current feature introduces no new technology choice. Findings come from the local source, tests, 003 contracts and plan, and the 003/004 PlantUML sources and rendered PNGs.

## Decision 1: Preserve the 003 synchronization architecture

**Decision**: Keep the authenticated activity EventSource, revision-only notifications, role-scoped current-view GET, and ActivityViewRefreshController. Continue applying authorized snapshots in place.

**Rationale**: The existing controller already limits each page to one active view request, retires superseded requests, coalesces repeated hints, ignores late responses, and preserves the last authorized view during recovery. The diagram sequence explicitly shows in-place updates while a student types and requires local input and scroll stability. A page reload conflicts with FR-004.

**Alternatives considered**: Reintroducing periodic full-page reloads or adding a separate polling loop would replace the active input element and duplicate the existing synchronization path. Sending submitted answers in SSE would bypass the role-scoped view boundary and expose answer text in event payloads. Neither is used.

## Decision 2: Use persisted submissions for submitted-answer display

**Decision**: Treat the existing encrypted GroupSubmission as authoritative. While a question is submitted or returned, display the answer from the authenticated group's ownAnswer view. Continue to use the page-local draft for editable and recalled questions. After a successful receipt, show the submitted value with the existing server trim rules until the next authorized view supplies the saved text. Rejected or uncertain operations keep their text editable.

**Rationale**: The rushing/paused student DTO already includes the authenticated group's ownAnswer, while StudentBuzzerActivity currently renders its textarea from drafts alone. Its submit handler deletes accepted drafts after a receipt that intentionally contains no answer text, which can leave the locked field blank. The group-scoped GET survives same-session refresh and provides the server-normalized text.

**Alternatives considered**: Keeping the submitted answer only in component state would lose it on refresh. Rendering all group submissions would violate 003 privacy rules. Adding answer text to mutation receipts would duplicate a protected view and create another stale-data path. No persistent field is added.

## Decision 3: Add the own answer to the existing result projection

**Decision**: Extend the existing student result DTO with an optional ownAnswer projection for the authenticated group's submitted or returned record. Populate it in the current GET serializer for round-ended and activity-finished phases. Keep the existing winner field unchanged and public according to 003.

**Rationale**: The current result projection contains only winners, but FR-002 and AC-5 require the student to recognize the group's own submitted answer, including an answer the teacher returned. GroupSubmission records already contain the answer and status. The server can filter these records using the group identity from the validated session.

**Alternatives considered**: Do not show own answers after the round ends would violate FR-002. Return complete submission lists to students would leak other groups' answers and metadata. A new answer-history endpoint or stored duplicate is unnecessary.

## Decision 4: Separate teacher controls from long-content scrolling

**Decision**: Keep the phase title and primary actions available while question, answer, and summary regions scroll internally. Use the available desktop width for bounded question navigation and current detail/summary; reflow these areas at the two narrower target viewports.

**Rationale**: In the current TeacherBuzzerActivity, timer and pause/continue/end controls are rendered inside the only long scroll region, so they can scroll out of view. TeacherPage also divides the activity panel's vertical height with the current Guided Notes panel. The spec requires controls to remain usable and long content to be reachable without outer-page scrolling.

**Alternatives considered**: A single tall scroll region with controls at its bottom reproduces the reported long-distance interaction. Relying only on CSS sticky behavior inside existing nested scroll containers is fragile and does not prove the keyboard, height, or overflow requirements. The design instead separates persistent controls and bounded content regions, then requires browser verification at the specified sizes.

## Decision 5: Reuse current dependencies, storage, and authorization

**Decision**: Use existing React state, CSS/Tailwind layout, DTOs, the 001 page-bound authentication, and the 003 encrypted activity store. Keep drafts in the existing page/activity/round sessionStorage namespace.

**Rationale**: The repository already has the required libraries and tests. The feature is a projection and layout change, not a new data workflow. Keeping the current session and storage boundaries avoids changing accepted behavior from 001–003.

**Alternatives considered**: A new client state library, database, service, encryption key, or event channel is not justified by any accepted requirement.

## Evidence reviewed

- [003 implementation plan](../003-buzzer-activity/plan.md), [003 API contract](../003-buzzer-activity/contracts/buzzer-activity-api.md), [003 data model](../003-buzzer-activity/data-model.md), and [003 quickstart](../003-buzzer-activity/quickstart.md).
- [StudentBuzzerActivity](../../src/client/components/StudentBuzzerActivity.tsx), [TeacherBuzzerActivity](../../src/client/components/TeacherBuzzerActivity.tsx), [TeacherPage](../../src/client/pages/TeacherPage.tsx), [activity refresh controller](../../src/client/buzzer-activity/activity-events.ts), [activity service](../../src/server/buzzer-activity/buzzer-activity-service.ts), and [shared activity contracts](../../src/shared/buzzer-activity-contracts.ts).
- Existing student submissions, refresh-controller, teacher workspace, and viewport tests under tests/unit/client.
- diagrams/buzzer-activity-components.puml/.png, diagrams/buzzer-activity-classes.puml/.png, and diagrams/buzzer-activity-sequence.puml/.png. The PNGs were opened and checked against their PlantUML sources.

No unresolved technical choice or clarification remains for this plan.

