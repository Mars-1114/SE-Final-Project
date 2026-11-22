# Quickstart: 004 - 搶答體驗修正

This guide records implementation verification for [spec.md](./spec.md), [plan.md](./plan.md), [data-model.md](./data-model.md), and [the contract delta](./contracts/buzzer-activity-ux.md). It uses 003's existing app setup and synthetic classroom accounts. Do not print credentials, the encryption key, raw answer data, or decrypted classroom state.

## Prerequisites

- Node.js 24.7 or newer and npm.
- Existing private .env.local configuration and demo accounts as documented in [003 quickstart](../003-buzzer-activity/quickstart.md). Do not print credentials, the encryption key, raw answer data, or decrypted classroom state.
- A current browser with the Web Locks API and EventSource support, with separate teacher and student pages for the configured groups.
- One current activity containing at least three questions. Use synthetic answer text. For the layout stress case, use at least 20 long questions and multiple long answers per question.

## Start the local app

From the repository root, run the API and client in two terminals:

    npm run api:dev

    npm run dev

Open http://localhost:5173 and sign in using the existing synthetic teacher and student accounts.

## Automated implementation verification

After implementation, run:

    npm run typecheck
    npm run test:run
    npm run build

Results from the repository root:

- `npm run typecheck` — passed (`tsc --noEmit` for client and server projects).
- The full suite after T020–T023 passed: 34 test files and 248 tests. The run used permission to bind/connect local loopback test servers.
- The latest full suite after T024–T025 completed with 249/250 tests passing; one unrelated encrypted Guided Notes storage test failed while replacing its temporary file with `GuidedNotesStorageError`. That test file passed independently (12/12).
- `npm run test:run -- tests/unit/client/buzzer-activity-submissions.test.tsx --maxWorkers=1` — passed (18/18), including the deferred submit/recall scope tests and the specified length feedback.
- Running the complete suite inside the restricted sandbox first failed 48 integration cases across 9 files with `EACCES 127.0.0.1` while connecting to ephemeral local test servers. The same full command passed after local loopback access was allowed; the affected submission integration file also passed independently (6/6).
- Earlier full parallel reruns also had an intermittent `GuidedNotesStorageError` in `tests/unit/server/encrypted-guided-notes-store.test.ts` while replacing an encrypted temp file; the affected test file passed by itself (12/12).
- `npm run build` — passed (server typecheck and Vite production build).

The authenticated classroom scenarios below are manual follow-up procedures. This implementation turn used local synthetic fixtures and test principals and did not sign in to or modify a browser classroom session. T019 remains incomplete until the authenticated browser checks are run; see the final verification record below.

## Student answer visibility and lifecycle

1. In a live round, submit different synthetic answers from two student groups. Give one answer leading and trailing whitespace and an internal line break. Use a test interceptor to hold post-submit current-view responses for more than 1,000 ms while allowing the submit receipt through. Measure from receipt arrival to the first render of the accepted text and submitted/read-only status. The elapsed time must be at most 1,000 ms. Confirm the display removes only the leading/trailing whitespace and matches the saved text after the authorized view applies.
2. Inspect both groups' rendered views and current-view responses during rushing and pause. Confirm each group sees only its own answer. Other groups' answers, including the current first-ranked answer, and their submission counts and ranks must be absent.
3. Refresh the same valid student page during the round. Confirm the current group sees the server-saved answer, not an empty draft. Confirm the submitted answer stays visible while the activity is paused.
4. Resume the round and recall one answer. Confirm the original trimmed text returns to an editable field, and an old delayed submitted snapshot cannot relock or clear the newer recalled draft. Edit and submit again.
5. Have the teacher return a current answer. Confirm the owning group still reads the exact answer with a returned status and cannot edit or resubmit it.
6. End the round and then finish the activity in separate runs. In each result view, confirm the student sees their own submitted or returned answer, including when another group is the public winner. Confirm each student sees only their own submission plus the existing public winner; other groups' non-winning answer, counts, ranks, and receipt details remain absent.

## Background update focus and recovery

1. Focus an editable answer textarea, type for 60 seconds, and trigger at least 12 countdown/status updates. Include insertion in the middle of text and active text selection. Record value, active element, selectionStart/selectionEnd, page scroll, and internal work-region scroll before and after every update.
2. Repeat while a submission or recall is accepted and while the other group's activity update arrives. Confirm text and focus are preserved until the authorized current view applies; a retired older response cannot overwrite the newer operation.
3. Leave one editable draft and one submitted answer eligible for recall. Separately simulate a failed read and a timed-out read, then reconnect while holding the replacement current-view response. Confirm the last authorized view, draft, focus, caret/selection and scroll remain in place, the Traditional Chinese recovery status is visible, and any unconfirmed answer is still unsent. Check that single submit, batch submit and recall stay disabled through reconnect. Release a fresh snapshot authorized for the same session and confirm only actions still eligible in its phase and question state become available.
4. With an answer textarea focused, trigger countdown expiry and teacher early-end in separate runs. Confirm results appear in the same page and focus moves to the result heading. Repeat with focus outside an answer field and confirm no forced focus jump.
5. Inspect navigation and network behavior during all updates. The document must not reload or navigate, and the event stream must contain only the existing activity identity/revision hint.

## Teacher workspace and viewport acceptance

At 100% zoom, open preparation, rushing, paused, round-ended, and finished views at 1280×720 and 1280×600 CSS pixels. Use at least 20 long questions and multiple long answers per question.

- Confirm available desktop width is used for question navigation/selection and current answer detail or summary.
- Scroll each question, answer, and summary region to its end. Confirm the current phase's primary controls remain visible and operable with mouse and keyboard.
- Confirm each internal overflow region is keyboard-focusable, labeled, and does not clip text. Confirm the outer document has no horizontal or vertical scroll.
- Repeat all phases at 768×1024 and 390×844. Confirm the work areas reflow, controls and long content remain reachable, and the outer page does not scroll.

## Student viewport acceptance

At 100% zoom, repeat the following checks at 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels in waiting, rushing, paused, round-ended, and finished views.

- Confirm the outer document has zero horizontal or vertical scroll. Use long questions, answers and result lists in the applicable phases to force internal overflow.
- Use both mouse and keyboard to reach the last item, all answer or result text, any synchronization status or error text, and the available actions. Confirm no content is hidden or clipped.
- Record the role, viewport, phase, and outcome for each check.

## Implementation verification record

The local browser viewport check used synthetic fixtures with 20 long questions and two long answers per question. It rendered the actual student and teacher activity components and the responsive teacher workspace at 100% zoom. It covered both roles in waiting/preparation, rushing, paused, round-ended, and finished phases at 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels.

- At every role, phase, and size, the document dimensions matched the viewport; the outer page did not scroll.
- Teacher phase controls stayed visible. Question navigation and answer/detail regions were separately labeled, keyboard-focusable, and internally scrollable.
- Student live and result regions were labeled, keyboard-focusable, and internally scrollable. Waiting showed no answer controls.
- Keyboard `End` moved the focused teacher and student content regions while leaving document scroll at zero.
- Pointer selection of teacher question 20 at 1280×600 scrolled the navigation region to its end (`scrollTop=684`) and selected its detail. Pointer focus of the student answer field for question 20 at 390×844 scrolled the answer region to its end (`scrollTop≈15711`) while document scroll remained zero.
- This viewport harness used local synthetic data and did not exercise an authenticated classroom session. Receipt timing, refresh/reconnect recovery, result privacy, and focus transitions are covered by the unit and integration tests above.
- T020 mixed-batch regression held the authorized view by leaving the refresh callback pending: the accepted item displayed its trimmed answer and locked status, while the rejected item retained an editable draft and unsent label.
- T021 regression confirmed an accepted recall immediately restores the saved text and editable field, preserves edits through a stale submitted snapshot, and yields to a newer recalled or returned view.
- T022 regression moved focus from an answer field to the bulk action and applied round end synchronously; focus stayed with the intentional control instead of jumping to results. The focused-answer round-end case still transfers focus to the results heading.
- T023 client regressions accepted exactly 2,000 supplementary Unicode code points after trimming whitespace (single and batch), rejected 2,001 (single and batch), and verified that the textarea has no native `maxLength`. The submission integration test accepted trimmed 2,000-emoji input and rejected 2,001.
- T024 deferred submit and recall receipts were released after switching to another activity and round with the same question number. The new draft, focus, editable state, current in-flight busy state and storage entry remained unchanged; the retired operations did not show messages or refresh the new authorized view. Current-scope receipt handling remained active.
- T025 single and batch over-length validation retained the trimmed Unicode code-point limit and displayed the required message: `每題答案需為 1 到 2,000 個字元。`
- T019 authenticated browser acceptance was not completed: this run had no authenticated classroom browser session. The manual 60-second/12-update focus and selection trace, held-current-view timing, failed/timed-out reconnect sequence, expiry/early-end focus in the live browser, and two-group live/result browser privacy checks remain unverified. Automated UI and API coverage passed, including two-group privacy integration cases, but it does not replace these browser observations.

The final privacy review confirmed that live answer views expose only the authorized group's own answer; result views expose that answer plus the existing public winner, without other groups' private submission data. The SSE event remains revision-only, the existing validation and session checks remain in place, and new user-facing messages are in Traditional Chinese.

The integrated components, service, DTO contracts, and spec were compared with the 003/004 component, class, and sequence PlantUML sources and all three PNG renders. The sequence source and render were regenerated with the accepted result-view contract; the final diagrams match the implementation.

## Traceability

- Own answer display, submit/recall/return, and result privacy: TC-01–TC-02, TC-E02–TC-E05, SC-001 and SC-006.
- Stable typing, stale refreshes, reconnection, and result focus: TC-03–TC-04, TC-E01–TC-E05, SC-002.
- Teacher controls and long-content reachability: TC-05, TC-E06–TC-E07, SC-003–SC-004.
- Teacher and student viewport fit: SC-005 and T017.

