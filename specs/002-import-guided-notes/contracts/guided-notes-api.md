# Guided Notes API Contract

These same-origin JSON routes extend the existing local Express app. The browser sends credentials with same-origin requests. Every route except the external Google API call requires the existing 001 page session.

## Authentication and response rules

- Every request includes `X-Page-Id` and the matching `auth_session_<pageId>` HttpOnly cookie used by 001.
- The server validates that exact cookie against `SessionRegistry` on every request. It never falls back to another page's cookie.
- Only an active teacher identity may read or mutate Guided Notes. A student receives a Traditional Chinese authorization error; missing, expired, or replaced sessions retain the corresponding 001 behavior.
- Responses use `Cache-Control: no-store`. The browser does not persist flow/preview IDs, question text, or name drafts across page refresh.
- API errors follow the existing response shape `{ "error": "繁體中文訊息", "code": "STABLE_CODE" }`. Format validation may include an `errors` array with worksheet, current cell address, recoverable question number, reason, and correction hint.
- Return flow/preview IDs and contract-defined display text only to the authorized teacher page. Exclude source URLs, raw contents, flow/preview IDs, keys and plaintext records from logs, including request paths and bodies. Exclude keys, full share URLs, session internals, raw storage records and stack traces from every response.

## Current note

### GET `/api/guided-notes/current`

Returns the single current Guided Notes or an empty value.

Success `200`:

~~~json
{
  "revision": "opaque-state-revision",
  "currentNote": {
    "id": "opaque-note-id",
    "name": "單元一",
    "sourceTitle": "Google Sheets 文件名稱",
    "importedAt": "2026-11-18T09:00:00.000Z",
    "questionCount": 2,
    "questions": [
      { "number": "1", "text": "題目文字" },
      { "number": "3", "text": "另一題" }
    ]
  }
}
~~~

When empty, return `200` with `{ "revision": "opaque-state-revision", "currentNote": null }`. All successful mutations return this same state shape with a fresh revision, including deletion to empty. Rejected operations leave the persisted revision and current note intact. Express question numbers as canonical ASCII decimal strings matching `^[1-9][0-9]*$` in every request and response, including deletion selections and recoverable format-error numbers.

## Import preview and confirmation

### POST `/api/guided-notes/import-flows`

Request:

~~~json
{ "openSequence": 2 }
~~~

On entry or reload, the client increments and saves a page-local sequence in `sessionStorage` before sending the request. Retrying the same initialization request reuses its sequence. This counter is the only import-flow value persisted by the browser. The server accepts a positive safe integer and compares it atomically with the highest accepted sequence for the authenticated teacher session/page:

- A higher sequence creates a new opaque `flowId`, records the new sequence and invalidates the previous flow, preview and pending validations.
- An equal sequence returns the same active flow without changing its preview. If that flow has already been disposed, reject the request.
- A lower sequence returns `409 STALE_IMPORT_FLOW` and leaves the active flow and preview intact. A replay of a disposed flow also returns this error.

Return `200` with `{ "flowId": "opaque-import-flow" }` for a created or idempotently retried flow. The UI waits for the latest initialization before enabling validation and ignores responses from older attempts. Retain the highest sequence across flow disposal or preview expiry while the teacher session remains active.

### POST `/api/guided-notes/import-previews`

Request:

~~~json
{
  "googleSheetsUrl": "https://docs.google.com/spreadsheets/d/...",
  "flowId": "opaque-import-flow",
  "expectedRevision": "opaque-state-revision"
}
~~~

Validate URL scheme, exact host, document path, and identifier before making any external call. Extract the identifier and call only the fixed Google Sheets API v4 endpoint with the server-side API key. Read the workbook's title, every worksheet's cell string values, and merge ranges; scan dynamically.

For a valid document, keep its immutable parsed snapshot in server memory and return `200`:

~~~json
{
  "previewId": "short-lived-opaque-token",
  "sourceTitle": "Google Sheets 文件名稱",
  "questionCount": 2
}
~~~

Check the active flow and reserve a new validation generation before waiting on I/O, invalidating its previous generation and preview. Check the displayed revision before reading Google Sheets. After the read, recheck the session, flow and generation before returning a preview or any source-derived result. Obsolete requests return `410 PREVIEW_EXPIRED`. The preview binds the checked revision and expires after 15 minutes. No current-note data changes at this stage.

### POST `/api/guided-notes/import-previews/{previewId}/confirm`

Request:

~~~json
{ "name": "單元一" }
~~~

Validate and trim the name using the 1–100 Unicode-character rule. Use the exact validated in-memory source snapshot and the confirmation-time name; do not reread Google Sheets. If the preview is invalid or expired, return `410 PREVIEW_EXPIRED` and ask the teacher to validate the source again.

Inside the shared mutation coordinator, revalidate the teacher session and the unconsumed preview's active flow and generation, compare its bound revision to the current revision, check `ActivityUseGuard`, and atomically create or replace the note with a fresh revision. A revision mismatch returns `409 STALE_CURRENT_NOTE` and requires reloading current state and validating again. Future activity start and finish transitions must share the coordinator. Success `200` returns the updated state and consumes the preview. A rejected or failed write preserves current state.

### DELETE `/api/guided-notes/import-flows/{flowId}`

Invalidate the matching active flow and all its work, even if no preview has been published. Return `204` for an already invalidated or unknown flow on the authenticated page. Cancel or leave discards local state immediately and sends best-effort disposal. On returning or refreshing, creating the new flow invalidates the previous one if disposal did not arrive. Late disposal for an old flow leaves the new flow and saved state intact.

## Rename

### PATCH `/api/guided-notes/current/name`

Request:

~~~json
{ "expectedNoteId": "opaque-note-id", "expectedRevision": "opaque-state-revision", "name": "新名稱" }
~~~

Update the name inside the shared mutation coordinator after checking the activity guard and comparing both `expectedNoteId` and `expectedRevision` with the current state. The client uses the state displayed when it starts the action. A mismatch returns `409 STALE_CURRENT_NOTE` and asks the teacher to reload. Success returns the updated state.

## Delete selected questions

### DELETE `/api/guided-notes/current/questions`

Request:

~~~json
{ "expectedNoteId": "opaque-note-id", "expectedRevision": "opaque-state-revision", "questionNumbers": ["3"] }
~~~

The client calls this route after the teacher explicitly confirms the displayed selection. Within the shared mutation coordinator, compare the expected ID and revision, check activity use, and require a non-empty distinct selection belonging to the current note with at least one question remaining. Remove only the selected questions and their paired answer areas. Return the updated state or preserve the current state and return the applicable error.

## Delete the current note

### DELETE `/api/guided-notes/current`

Request:

~~~json
{ "expectedNoteId": "opaque-note-id", "expectedRevision": "opaque-state-revision" }
~~~

The client calls this route after explicit teacher confirmation. Within the shared mutation coordinator, compare the expected ID and revision and check activity use, then atomically save the new empty state. Success returns its fresh revision with `currentNote: null`. Canceling or closing the confirmation dialog does not call this route.

## Error codes

| Code | HTTP | Meaning |
|---|---:|---|
| `INVALID_SOURCE_URL` | 400 | URL is blank or is not an accepted Google Sheets link. |
| `SOURCE_NOT_FOUND` | 404 | The document identifier does not resolve to a readable public sheet. |
| `SOURCE_NOT_READABLE` | 403 | Sharing or organizational policy does not permit read access. |
| `SOURCE_UNAVAILABLE` | 503 | Google API timed out or returned a temporary service failure. |
| `INVALID_FORMAT` | 422 | The complete workbook has one or more marker errors. |
| `INVALID_NAME` | 400 | The name is empty, over 100 characters, or contains a line break/control character. |
| `INVALID_FLOW_SEQUENCE` | 400 | The flow initialization sequence is missing or is not a positive safe integer. Display 「無法開啟匯入流程，請重新載入頁面。」 |
| `STALE_IMPORT_FLOW` | 409 | The flow initialization is older than the latest accepted one, or its flow has been disposed. If the request still belongs to the current view, display 「匯入流程已更新，請重新開啟匯入。」 |
| `PREVIEW_EXPIRED` | 410 | The flow, validation generation or preview is no longer active for the teacher page. Start a fresh validation. |
| `STALE_CURRENT_NOTE` | 409 | The expected revision no longer matches the saved state. Reload it and revalidate the source before retrying an import. |
| `GUIDED_NOTES_IN_USE` | 409 | An unfinished activity currently uses the note. |
| `INVALID_QUESTION_SELECTION` | 400 | The selection is empty, duplicated, stale, absent, or would delete every question. |
| `STORAGE_UNAVAILABLE` | 503 | The encryption key, encrypted record, or atomic persistence operation is unavailable. |

All messages are Traditional Chinese, actionable, and omit secrets and raw source contents.





