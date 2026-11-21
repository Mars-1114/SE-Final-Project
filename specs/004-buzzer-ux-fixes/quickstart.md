# Quickstart: 004 - 搶答體驗修正

This guide defines planned implementation verification for [spec.md](./spec.md), [plan.md](./plan.md), [data-model.md](./data-model.md), and [the contract delta](./contracts/buzzer-activity-ux.md). It uses 003's existing app setup and synthetic classroom accounts. This planning task does not run product tests.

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

## Planned automated verification

After implementation, run:

    npm run typecheck
    npm run test:run
    npm run build

Record the exact command and result in the implementation report. No product tests were run during planning.

## Student answer visibility and lifecycle

1. In a live round, submit two different synthetic answers from the two student groups. Within one second, confirm each group sees its exact accepted text and a submitted/read-only status; confirm neither sees the other group's non-winning text.
2. Refresh the same valid student page during the round. Confirm the current group sees the server-saved answer, not an empty draft. Confirm the submitted answer stays visible while the activity is paused.
3. Recall one answer. Confirm the original trimmed text returns to an editable field, and an old delayed submitted snapshot cannot relock or clear the newer recalled draft. Edit and submit again.
4. Have the teacher return a current answer. Confirm the owning group still reads the exact answer with a returned status and cannot edit or resubmit it.
5. End the round and then finish the activity in separate runs. In each result view, confirm the student sees their own submitted or returned answer, including when another group is the public winner. Confirm each student sees only their own submission plus the existing public winner; other groups' non-winning answer, counts, ranks, and receipt details remain absent.

## Background update focus and recovery

1. Focus an editable answer textarea, type for 60 seconds, and trigger at least 12 countdown/status updates. Include insertion in the middle of text and active text selection. Record value, active element, selectionStart/selectionEnd, page scroll, and internal work-region scroll before and after every update.
2. Repeat while a submission or recall is accepted and while the other group's activity update arrives. Confirm text and focus are preserved until the authorized current view applies; a retired older response cannot overwrite the newer operation.
3. Simulate a synchronization failure and reconnect while an unsent draft is present. Confirm the draft remains editable, the Traditional Chinese status is visible, and no unconfirmed answer is shown as submitted.
4. With an answer textarea focused, trigger countdown expiry and teacher early-end in separate runs. Confirm results appear in the same page and focus moves to the result heading. Repeat with focus outside an answer field and confirm no forced focus jump.
5. Inspect navigation and network behavior during all updates. The document must not reload or navigate, and the event stream must contain only the existing activity identity/revision hint.

## Teacher workspace and viewport acceptance

At 100% zoom, open preparation, rushing, paused, round-ended, and finished views at 1280×720 and 1280×600 CSS pixels. Use at least 20 long questions and multiple long answers per question.

- Confirm available desktop width is used for question navigation/selection and current answer detail or summary.
- Scroll each question, answer, and summary region to its end. Confirm the current phase's primary controls remain visible and operable with mouse and keyboard.
- Confirm each internal overflow region is keyboard-focusable, labeled, and does not clip text. Confirm the outer document has no horizontal or vertical scroll.
- Repeat all phases at 768×1024 and 390×844. Confirm the work areas reflow, controls and long content remain reachable, and the outer page does not scroll.

## Traceability

- Own answer display, submit/recall/return, and result privacy: TC-01–TC-02, TC-E02–TC-E05, SC-001 and SC-006.
- Stable typing, stale refreshes, reconnection, and result focus: TC-03–TC-04, TC-E01–TC-E05, SC-002.
- Teacher controls, long-content reachability, and viewport fit: TC-05, TC-E06–TC-E07, SC-003–SC-005.

