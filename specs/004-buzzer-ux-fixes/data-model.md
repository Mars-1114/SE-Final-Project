# Data Model: 004 - 搶答體驗修正

This feature reuses the 003 encrypted classroom state and local page draft. It adds no persisted entity, storage key, migration, or history record. The only server data change is a filtered projection of existing submissions in the current-view response.

## Existing persisted entity

### GroupSubmission

Stored in the existing encrypted classroom aggregate for the current activity and round.

- **Fields used**: submission ID, groupCode, questionNumber, answerText, receivedAt, remainingTimeAtReceive, success-count snapshot, rank, and status.
- **Statuses**: submitted, recalled, or returned, as defined by 003.
- **Relationship**: belongs to one authenticated student group, one question, and one activity round.
- **Validation**: unchanged from 003. Answers are trimmed and must contain 1–2,000 characters. Recall is allowed only under the existing round rules. A returned answer stays read-only and cannot be submitted again.
- **Persistence**: unchanged. Accepted operations use the existing serialized coordinator and encrypted classroom store. No student answer is added to logs or events.

## Student projections

### StudentOwnAnswerView

A role- and group-scoped projection built from GroupSubmission for the validated student session. It is not a new stored record.

- **Fields**: questionNumber, answer, status.
- **Live phases**: rushing and paused views expose the group's own current answer/status as already defined by 003. A submitted or returned answer is read-only. A recalled record has no answer text and the question is editable subject to existing phase capabilities.
- **Result phases**: round-ended and activity-finished views add only the authenticated group's submitted or returned answer/status for each applicable question. The existing publicly allowed winner remains a separate projection. A recalled record is not exposed as a submitted answer.
- **Privacy rule**: never include another group's submission text, count, rank, receipt time, or non-winning record in a student projection. Group identity comes from the validated server session, never a request field.
- **Transitions**: editable draft → accepted submitted answer → teacher-returned read-only answer; accepted submission → recalled answer restored to the editable local draft; rushing/paused → result view with own submitted/returned answer plus allowed winners.

### StudentDraft

Unsubmitted answer text held in the original page's sessionStorage, as in 003.

- **Fields**: pageId, activityId, roundId, answerTextByQuestion.
- **Relationship**: scoped to one authenticated page, activity, and round; never uploaded or shared with another group.
- **Behavior**: preserve its value, focused input, caret/selection, page scroll, and internal scroll during background synchronization. On submit, retain the server-normalized accepted text in a temporary client pending state until the authorized view confirms the server value. Rejected or unconfirmed text stays editable. On successful recall, restore the last accepted text to the editable draft. Clear drafts only under the existing 003 logout/session/activity/round rules.

## Teacher projection

### TeacherActivityWorkspace

A transient view over the existing TeacherActivityRecordDto, not a server entity.

- **Data**: phase, activity questions and used flags, round list, submission details, winners, clock, and summary rates. All are already supplied by the 003 teacher view.
- **Local UI state**: selected question number when a detail panel needs a current question; current phase; expanded or selected work region if required by the responsive layout.
- **Behavior**: keep the phase's primary controls available while internal question, answer, or summary content scrolls. Keep each overflow region mouse- and keyboard-operable and make all content reachable.
- **Persistence**: selected question and panel state are not written to the classroom store or exposed through an API.

## State and consistency rules

- Server-accepted submission and return state always overrides temporary client state after a current authorized snapshot is applied.
- An old GET or SSE-derived refresh cannot overwrite a later accepted submit, recall, or return. Reuse the 003 view revision and refresh-controller ordering.
- A submit receipt confirms per-question acceptance but carries no answer text. Until the current view reflects the accepted answer, retain and lock the submitted value after applying the server's leading/trailing whitespace removal and preserving internal line breaks. Only a confirmed item receives the submitted status.
- The result view is assembled from existing round submissions and the server-derived group identity; no new database query route is introduced.

