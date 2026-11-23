# Implementation Report: 006 - Question Groups

## Automated Validation

| Command | Result |
| --- | --- |
| `npm run typecheck` | Passed; client and server TypeScript checks completed without errors. |
| `npm run test:run` | Passed; 41 test files and 353 tests passed (24.93 seconds). |
| `npm run build` | Passed; server typecheck and production Vite build completed. |
| `git diff --check` | Passed; no whitespace errors. |

## SC-005 Manual Timing

| Case | Elapsed | Limit | Result |
| --- | ---: | ---: | --- |
| TC-03 teacher selects Group 1 and standalone Q5, then starts the round | 6.43 seconds | 30 seconds | Pass |
| TC-05 student fills both blank group fields and uses the shared submit action; both answers are accepted | 0.21 seconds | 120 seconds | Pass |

TC-05 was measured in Chrome using synthetic worksheet and account data. Timing began with both group fields blank and stopped when the accepted group answers were locked on screen.

## Browser Acceptance: TC-08 / TC-E08

Checked at 100% browser zoom (Chrome headless, device scale factor 1). Each cell passed its viewport and interaction assertions; the document had no page-level horizontal or vertical scrolling.

| View | 390×844 | 768×1024 | 1280×720 | 1280×600 |
| --- | --- | --- | --- | --- |
| Teacher current notes and management actions | Pass | Pass | Pass | Pass |
| Teacher group deletion dialog; in-bounds, keyboard group selection and cancel | Pass | Pass | Pass | Pass |
| Teacher mixed group and standalone round selection; start enabled | Pass | Pass | Pass | Pass |
| Student live round with long prompts and answer fields | Pass | Pass | Pass | Pass |
| Student incomplete group error while valid group and single are accepted | Pass | Pass | Pass | Pass |
| Student complete group submitted and locked | Pass | Pass | Pass | Pass |
| Student whole-group recall and editable members | Pass | Pass | Pass | Pass |
| Student complete group resubmitted and locked | Pass | Pass | Pass | Pass |
| Student group locked after a member is returned by the teacher | Pass | Pass | Pass | Pass |

- Teacher deletion controls opened by mouse; Space selected both group members; the dialog remained within all four viewports. Mouse selection combined Group 1 and standalone Q5, and the teacher could start the round.
- Student internal question lists scrolled with both mouse wheel and keyboard. Submission, recall, and resubmission used the shared submit action and whole-group recall control.
- At every size, pausing and resuming while editing preserved the answer value, focused field, selection range, internal list scroll position, and document scroll position.
- The narrow teacher layout now gives the current-notes panel enough height for its actions; content remains reachable through the workspace's own scroll region.
- Headless Chrome did not return screenshots for a few dense teacher states. Their viewport bounds, selected state, reachability, and control state were checked directly in the live browser. No browser acceptance cases were skipped.

## Coverage Map

| Case IDs | Evidence and result |
| --- | --- |
| TC-01–TC-02, TC-E01–TC-E04 | Parser and import unit/integration coverage passed. Includes mixed grouped/single worksheets, cross-sheet membership, malformed markers, missing/duplicate answer markers, and whole-import rejection. |
| TC-03 | Teacher preparation and server selection tests passed; SC-005 teacher timing passed in 6.43 seconds. |
| TC-04, TC-E05 | Group deletion, confirmation/cancellation, partial-selection rejection, stale revision, and in-use protections passed in client and integration coverage. |
| TC-05–TC-06 | Shared group submission/resubmission, mixed singles and groups, incomplete-group receipts, blank-group skipping, stored round order, per-answer success-count snapshots, retained drafts, and accepted-unit status passed. TC-05 shared-action timing passed in 0.21 seconds. |
| TC-07, TC-E09 | Restart persistence, legacy data compatibility, answer isolation, hidden student ranking, authorization expiry/revocation, redacted logging, and source worksheet immutability passed. |
| TC-08, TC-E08 | Real-browser four-size matrix, long content, keyboard/mouse reachability, overflow, focus/caret/selection/scroll preservation, and returned-group lock passed. |
| TC-E06–TC-E07 | Blank, incomplete, overlength Unicode, mixed valid/invalid batches, atomic storage failure, idempotency, deadline, and pause/end arbitration passed. |
| TC-E10 | Whole-group recall, ranking/count updates, full-group resubmission, pause/end rejection, and teacher-return group lock passed. |

All automated results above came from the exact commands listed in Automated Validation. Browser checks used synthetic data only.

## Diagram Review

Compared the implemented import, teacher selection/deletion, grouped submission, recall, resubmission, and teacher-return behavior with the component, class, and sequence diagrams. The existing PlantUML sources and rendered PNGs matched the implementation, so no diagram changes or re-rendering were needed.
