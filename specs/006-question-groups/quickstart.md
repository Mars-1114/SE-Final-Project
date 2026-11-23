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
7. In a separate worksheet containing only one two-question group, confirm a request to delete that group.
   - Expected: refusal explains how to delete the whole worksheet. Both questions, their answer areas and the worksheet revision are preserved.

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
   - Expected: every member leaves its per-question ranking and count together. Verify both answers have left the per-question ranking, teacher submission count and answer-rate numerator. Either member number can select the whole group.
5. Fill and resubmit all Group 1 answers.
   - Expected: the complete group is accepted with one new receive time and ranking in the stored round order.
6. Have the teacher return question 2 in Group 1, then try to recall or resubmit Group 1 from that student group.
   - Expected: both group actions are rejected; question 2 keeps its returned/refilled result and other member records are not partially changed. Other student groups remain independent.
7. Repeat submission at the deadline and in competition with teacher pause/end using 003's receive-time arbitration.
   - Expected: each attempted group is accepted or rejected as a whole; no member commits partially.

8. Give team B two wins in an earlier round of the same activity. Return to preparation and select the group containing questions 1 and 3 before single question 2. Start the new round and verify that the stored order follows the activity snapshot as 1, 2, 3. Have team B submit question 2 first. Team A starts with zero wins and submits valid answers to all three in one batch, in the order 1, 3, 2.
   - Expected: Team A wins question 1. When question 2 is processed, team A has one win against team B's snapshot of two, so team A takes question 2. Question 3 is processed last. Check rankings using the teacher view or stored state.
9. Inspect student responses and views during preparation, rushing, pause, round results and activity results.
   - Expected: No student rank data is returned or displayed. Published winners, own answer state and other visibility rules remain as defined by 003.

10. Start a fresh round with two complete two-question groups and a standalone question. In one group, enter an answer of 2,001 Unicode code points and a valid answer for its other member. Fill the second group and standalone question with valid answers. Use “一次送出” in the student UI, then repeat through the existing submission endpoint in an isolated fixture.
   - Expected: the overlength group saves no answers, its receipt identifies the invalid question and reason, and the UI retains both drafts. The valid group and standalone question are accepted in the same batch. Confirm there is no separate group submit button and the standalone question still has “送出本題”. A standalone-only batch retains its existing validation behavior.

## SC-005 Manual Timing

Use a fresh round and a synthetic worksheet containing one two-question group and one single question. Use a round duration longer than two minutes and short prompts with known answers. Record each elapsed time, the limit and pass/fail in `implementation-report.md`.

1. Teacher, TC-03: Start the timer when the preparation screen is ready with nothing selected. Select the two-question group and the single, then start the round. Stop when the teacher screen shows that rushing has begun. Pass at 30 seconds or less.
2. Student, TC-05: Start the timer when the two blank group answer fields are available. Fill both and send once. Stop when the student screen confirms both answers were accepted. Pass at 120 seconds or less.

## Browser Acceptance

At 100% browser zoom, check 390×844, 768×1024, 1280×720 and 1280×600 CSS-pixel viewports for:

- Teacher current note and group deletion dialog.
- Teacher round selection with mixed groups and singles.
- Student live round with long question text, all group answer fields, incomplete-group errors, recall and resubmission.
- Teacher-returned member and group lock state.
- Background refresh while an answer is being edited and while an internal list is scrolled.

Expected: no page-level horizontal or vertical scroll; all content and controls are reachable by mouse and keyboard; no content is clipped; active input value, focus, caret/selection and page/internal scroll position are preserved during background updates.

## Reporting

Implementation completion records the exact command result for typecheck, test:run and build, records the timed and viewport checks and explains any manual cases that could not run, and maps each result to the feature test case IDs in spec.md. No product test result is claimed by this plan.
