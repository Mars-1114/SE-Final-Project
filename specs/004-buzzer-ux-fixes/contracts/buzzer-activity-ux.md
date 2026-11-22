# Contract Delta: 004 - 搶答體驗修正

This document extends the existing [003 Buzzer Activity API Contract](../../003-buzzer-activity/contracts/buzzer-activity-api.md). It adds no route and changes no authentication, mutation, event, or persistence boundary.

## Student current view

Continue using the authenticated GET /api/buzzer-activity/current and the existing 001 page-bound session rules.

For rushing and paused phases, preserve the existing fields and expose only the authenticated group's own submitted-answer projection. Use the existing draft for editable questions. Successful submission receipts remain answer-free; the client retains the server-normalized submitted text temporarily until the authorized view confirms the stored value. Rushing and paused views expose no other group's answer, including an answer that is currently first-ranked.

For round-ended and finished phases, each result question continues to include the public winner field and adds:

- ownAnswer: null when this group has no current submitted/returned answer for the question.
- ownAnswer: { questionNumber, answer, status } when the authenticated group has a submitted or returned answer.

The result serializer must derive the group from the validated session and select the group's current activity record. Include no other group's non-winning submission, answer count, rank, receipt time, or status. Existing public winners remain governed by 003. Preparation still returns only the waiting view.

Example result question shape:

    {
      "questionNumber": "1",
      "text": "題目文字",
      "displayOrder": 1,
      "winner": {
        "questionNumber": "1",
        "answer": "公開的成功答案",
        "groupCode": "G02"
      },
      "ownAnswer": {
        "questionNumber": "1",
        "answer": "本組已提交或被退回的答案",
        "status": "returned"
      }
    }

## Submission and recall display

- Validate and trim answers using the existing 003 rules. For each question confirmed by a successful receipt, display the submitted value with leading/trailing whitespace removed and internal line breaks preserved. Show the submitted/read-only state within one second of receipt arrival even if the current-view GET is pending. Use the exact server answer when that view arrives.
- A rejected or uncertain submission remains an editable draft and is not shown as accepted.
- After successful recall, restore the recalled answer to the editable draft. The refreshed ownAnswer status determines whether the field is editable.
- After teacher return, keep the saved answer visible and read-only, with the existing Traditional Chinese returned status and no resubmit action.
- A stale or retired current-view response must not replace a newer submit/recall/return state. Reuse 003 revision hints, request supersession, late-response suppression, retry, and session teardown.

## Background synchronization and focus

- Keep the existing revision-only activity SSE payload; do not publish answer text or group submission details.
- Do not reload or navigate the page for status, countdown, submission, reconnect, or phase updates.
- While a question remains editable, update the same keyed input in place. Preserve unsent text, focus, caret/selection, page scroll, and internal region scroll.
- On a transition to round results caused by countdown expiry or teacher early end, if focus was in an answer textarea, move it to the result heading in the same page. The heading must be programmatically focusable. Otherwise retain the existing focus behavior.
- Keep the last authorized view and display the Traditional Chinese refresh/reconnect status on failure, timeout, and reconnect. Keep single-question submit, batch submit, and recall disabled until a fresh authorized snapshot applies. Then restore only the actions allowed by the new phase and question state.

## Teacher activity workspace

- Keep the current phase title/status and primary controls visible and operable while long activity content is scrolled at 1280×720 and 1280×600.
- Use bounded question navigation/selection and current detail or summary regions to use the available desktop width. Keep long questions, answers, lists, and summaries reachable in labeled keyboard-focusable internal regions.
- At 768×1024 and 390×844, reflow or stack the work areas without page-level scrolling, hidden content, or clipping.
- Keep all new and updated user-facing status and control text in Traditional Chinese and Taiwan usage.

## Existing behavior retained

003 remains authoritative for answer length, trim rules, empty-answer feedback, phase permissions, ranking, deadline ordering, role authorization, group privacy, encrypted storage, teacher returns, answer rates, and activity lifecycle. No new input field or error code is introduced.

