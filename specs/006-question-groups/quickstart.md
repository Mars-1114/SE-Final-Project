# Quickstart: 006 - 題組支援

## Prerequisites

- Windows local project checkout and Node.js 24.7.0 or later.
- Dependencies installed with the repository lockfile.
- Existing local application configuration and teacher/student test identities from README.md and feature 001.
- For the interactive import case, use the supplied public Google Sheet example or a synthetic public sheet. Automated tests should use synthetic workbook values and must not depend on network access.

## Automated Validation

After implementation, run from the repository root:

1. npm run typecheck
   - Expected: client and server TypeScript checks succeed.
2. npm run test:run
   - Expected: unit, client, and integration tests pass, including the 006 cases below.
3. npm run build
   - Expected: the production client build and server typecheck complete successfully.

Relevant existing suites to extend:

- tests/unit/server/marker-parser.test.ts
- tests/unit/server/encrypted-guided-notes-store.test.ts
- tests/unit/server/buzzer-activity-model.test.ts
- tests/unit/server/buzzer-activity-service.test.ts
- tests/unit/client/guided-notes-management.test.tsx
- tests/unit/client/teacher-buzzer-activity.test.tsx
- tests/unit/client/buzzer-activity-submissions.test.tsx
- tests/integration/guided-notes-import.test.ts
- tests/integration/guided-notes-management.test.ts
- tests/integration/buzzer-activity-import.test.ts
- tests/integration/buzzer-activity-submissions.test.ts

This planning task does not execute these product checks.

## Guided Notes Marker Verification

Use a synthetic single-workbook fixture based on the sample:

- Group 1: question 1 and question 2.
- Group 2: question 3 and question 4.
- Singles: question 5 and question 6.
- Answer areas: A1 through A6.

Run the marker parser tests. Expected outcomes: six questions, two groups with the expected members, two singles, and six same-number answer-area matches. Move members to different rows and worksheets and interleave unrelated questions; group membership must still depend only on groupNumber.

Then test malformed sources: question ID collision between a group and a single, group with one member, duplicate or missing Q/A, invalid group ID, and empty question text. Each source must be rejected as a whole with a worksheet/cell correction; no partial current note may be stored.

## Teacher Selection and Deletion

1. Import the valid mixed fixture and open the teacher preparation page.
2. Select Group 1 plus single question 5 and start a round.
   - Expected: questions 1 and 2 are both in the round, question 5 remains independent, and unselected questions are absent.
3. Submit a request containing only question 1 from Group 1.
   - Expected: the server rejects the start, creates no round, and does not mark any question used.
4. Delete Group 2 from current Guided Notes.
   - Expected: questions 3 and 4 and their answer areas are removed together; Group 1 and singles remain.
5. Submit a delete request containing only question 3.
   - Expected: INVALID_QUESTION_SELECTION; current note and revision are unchanged.
6. Attempt deletion while an unfinished activity uses the note and while the operation's note revision is stale.
   - Expected: existing 002 in-use/stale protection rejects the operation without mutation.

## Student Batch and Group Lifecycle

Use a round with Group 1, Group 2 and single question 5; use at least two synthetic student groups.

Run each numbered case with a fresh activity/round or an isolated student-group fixture so an earlier accepted answer does not affect a later eligibility check.

1. Enter both answers for Group 1, both for Group 2, and an answer for question 5; submit once.
   - Expected: each accepted item retains its question number, one shared operation/receive time and existing per-question rank behavior.
2. Enter one answer for Group 1, leave its other answer blank, complete Group 2 and question 5; use the all-answers action.
   - Expected: Group 1 is rejected as a complete unit with the missing number shown; Group 2 and question 5 are accepted; Group 1 drafts remain.
3. Leave Group 1 entirely blank and submit a valid single.
   - Expected: the untouched group is skipped and the single is accepted.
4. With every Group 1 answer submitted, recall Group 1 once.
   - Expected: every member leaves its per-question ranking and count together. Recall using only one member must never recall only that member.
5. Fill and resubmit all Group 1 answers.
   - Expected: the complete group is accepted with one new receive time and normal display-order ranking.
6. Have the teacher return question 2 in Group 1, then try to recall or resubmit Group 1 from that student group.
   - Expected: both group actions are rejected; question 2 keeps its returned/refilled result and other member records are not partially changed. Other student groups remain independent.
7. Repeat submission at the deadline and in competition with teacher pause/end using 003's receive-time arbitration.
   - Expected: each attempted group is accepted or rejected as a whole; no member commits partially.

## Browser Acceptance

At 100% browser zoom, check 390×844, 768×1024, 1280×720 and 1280×600 CSS-pixel viewports for:

- Teacher current note and group deletion dialog.
- Teacher round selection with mixed groups and singles.
- Student live round with long question text, all group answer fields, incomplete-group errors, recall and resubmission.
- Teacher-returned member and group lock state.
- Background refresh while an answer is being edited and while an internal list is scrolled.

Expected: no page-level horizontal or vertical scroll; all content and controls are reachable by mouse and keyboard; no content is clipped; active input value, focus, caret/selection and page/internal scroll position are preserved during background updates.

## Reporting

Implementation completion records the exact command result for typecheck, test:run and build, reports any manual browser cases that could not run, and maps each result to the feature test case IDs in spec.md. No product test result is claimed by this plan.
