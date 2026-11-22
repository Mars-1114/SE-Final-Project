# Question Groups: UI and API Contract

## Compatibility Goal

Extend the existing 002 Guided Notes and 003 buzzer contracts. No new route namespace or external service is introduced. Single-question requests remain valid. Older records with no groupNumber are treated as single questions. All answers and source locations continue to use the existing encrypted state and role-protected routes.

## Shared Question Shape

Current Guided Notes and teacher/student activity question DTOs add:

    groupNumber: canonical positive decimal string | null

groupNumber is null for a single question. For grouped questions, the value comes from the workbook marker. Historical persisted records missing the field map to null. A public current activity view may expose groupNumber because it describes the round's public question set; it must not expose another student group's answer.

Format errors retain the 002 response shape and source location. Add optional groupNumber when it can be recovered. The response must not include unrestricted workbook contents or credentials.

## Import and Teacher Management

### Import Preview

Existing import and confirmation endpoints remain unchanged.

Recognized markers:

- Grouped question: $G{groupNumber}_Q{questionNumber}_{text}$
- Single question: $Q{questionNumber}_{text}$
- Answer area: $A{questionNumber}$

All positions are found by scanning workbook values as in 002. Match A by questionNumber across singles and all groups. A valid import has globally unique canonical question numbers, a question and one answer area for every number, and at least two questions per group. Any invalid marker rejects the complete import snapshot and reports located corrections.

### Delete Selected Questions

Existing DELETE /api/guided-notes/current/questions request continues to send expectedNoteId, expectedRevision and questionNumbers. To delete a group, the client includes every question number in that group. The server independently checks group completeness against the current note inside the existing mutation coordinator.

- A complete valid group selection deletes the group and all member answer areas together.
- A selection containing only some members returns INVALID_QUESTION_SELECTION and leaves the note and revision unchanged.
- Existing note ID/revision checks, teacher authentication, ActivityUseGuard and at-least-one-question rule remain in force.
- A group appears as one selectable delete item; a single question remains an individual item.

## Teacher Round Selection

Existing POST /api/buzzer-activity/current/rounds request continues to send questionNumbers and durationMinutes. The teacher UI renders a grouped question set as one selection control. Selecting or clearing it expands to all or none of its member question numbers in the request.

Server validation uses the current activity snapshot:

- Every selected number must exist, be unused and belong to the current activity.
- If the request contains any member of a group, it must contain every member.
- Any invalid or partial selection rejects the whole start operation. No round is created and no question is marked used.
- A complete selected group and any selected singles form the round; unselected questions remain outside it.

The existing duration bounds, phase revision, page-bound teacher session and Chinese error behavior are unchanged.

## Student Answer Batch

Existing POST /api/buzzer-activity/current/rounds/{roundId}/submissions request remains a batch of answer items:

    { activityId, operationId, answers: [{ questionNumber, answer }, ...] }

The client submits entered nonblank values. Server groups candidate answers using the activity snapshot:

1. A single question is one unit and follows existing 003 answer validation.
2. Any group with at least one nonblank member answer is an attempted group. Validate all group members against the round, eligibility and the 1–2,000 Unicode-code-point rule.
3. Accept every answer in a valid group together, or reject all members of an invalid/incomplete group. Rejection results identify every affected question and the missing or invalid question numbers.
4. An entirely blank, not individually submitted group is skipped. It does not block other answers.
5. A batch can accept valid singles and complete groups even when another attempted group is incomplete. The rejected group's drafts remain available for correction.
6. If no valid question is accepted, return the existing actionable submission receipt/error state and show the missing question numbers for attempted groups.

Receipt entries continue to use questionNumber, accepted/rejected status, existing INVALID_ANSWER code where applicable, and Traditional Chinese error text. An incomplete group can return a rejected entry for a missing member that was omitted from the request; other receipt items keep their individual outcomes.

Accepted group members retain individual answer records, results, winner/ranking and display. They share the parent batch operation, receive time and sequence. Within the batch, accepted items continue to be processed in the round's display order for the 003 ranking calculation. A storage failure does not persist the uncommitted aggregate.

## Group Recall and Resubmission

### Recall

The existing DELETE /api/buzzer-activity/current/rounds/{roundId}/submissions/{questionNumber} route remains the recall entry point. For a single question, behavior is unchanged. For a grouped question, questionNumber identifies the group; the server expands all group members from the current activity snapshot.

Recall succeeds only during an open rushing phase when every member's latest answer for the requesting student group is submitted and no member was returned by the teacher. The server updates all group member answers to recalled in one coordinated save, using one receive time. If any member is returned, missing, already recalled, ineligible or the phase/deadline disallows recall, reject the whole group operation with no state change.

The student UI exposes one recall action for the group, not one per member. It may send any member questionNumber because the server resolves the complete group.

### Resubmission

Resubmission uses the existing submissions route and must include all group members in one operation. All members receive the same new submission time and follow 003's display-order arbitration. Partial group resubmission is rejected as a whole.

### Teacher Return

The existing POST /api/buzzer-activity/current/answers/return remains per question. Returning one grouped question changes only that question's result and performs the existing per-question rank refill. For that student group, the returned member disables recall and resubmission of the entire question group. Other student groups remain eligible under their own states.

## UI and Synchronization

- Use Traditional Chinese and Taiwan usage for group names, missing-answer messages, confirmation and errors.
- Show every group member in the teacher round and student answer views, with one group selection/recall action and separate answer fields.
- Preserve single-question per-question send, status and display behavior.
- Keep student answer text out of SSE events. Existing revision-only updates fetch the authenticated role-scoped current view.
- Keep group card and textarea keys stable during background refresh. Preserve active input value, focus, caret/selection, and page/internal scroll position.
- At 390×844, 768×1024, 1280×720 and 1280×600 CSS pixels at 100% zoom, avoid page-level scrolling; overflowing question lists and answers remain keyboard and mouse operable and are not clipped.

## Authorization and Privacy

- Import, delete and round selection are teacher-only and require the current 001 page-bound session.
- Answer submission and recall use the current authenticated student group; clients cannot choose a different group identity.
- Only the teacher and the relevant authenticated student group receive their existing authorized answer data.
- Group labels and full answer text do not go into logs. Credentials remain out of source and logs. Synthetic values are used in verification.

## Expected Error Outcomes

| Condition | Outcome |
| --- | --- |
| Malformed, duplicate or unpaired G/Q/A marker | INVALID_FORMAT; reject the full import and identify source location and correction. |
| Partial question-group deletion | INVALID_QUESTION_SELECTION; retain current note and revision. |
| Partial or stale group round selection | INVALID_QUESTION_SELECTION; do not start a round or mark any question used. |
| Missing, blank or overlength member in an attempted group | Reject every member of that group, retain drafts and identify missing/invalid question numbers; other valid batch units may succeed. |
| Partial group recall/resubmit or any member returned | Reject the full group operation; retain existing per-question status. |
| Expired session or wrong role | Reuse 001/003 authentication and authorization errors; no state change. |
