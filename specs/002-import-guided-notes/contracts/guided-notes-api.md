# Guided Notes API Contract

These same-origin JSON routes extend the existing local Express app. The browser sends credentials with same-origin requests. Every route except the external Google API call requires the existing 001 page session.

## Authentication and response rules

- Every request includes `X-Page-Id` and the matching `auth_session_<pageId>` HttpOnly cookie used by 001.
- The server validates that exact cookie against `SessionRegistry` on every request. It never falls back to another page's cookie.
- Only an active teacher identity may read or mutate Guided Notes. A student receives a Traditional Chinese authorization error; missing, expired, or replaced sessions retain the corresponding 001 behavior.
- Responses use `Cache-Control: no-store`. The browser does not persist preview IDs, question text, or name drafts across page refresh.
- API errors follow the existing response shape `{ "error": "繁體中文訊息", "code": "STABLE_CODE" }`. Format validation may include an `errors` array with worksheet, current cell address, recoverable question number, reason, and correction hint.
- Never include the Google API key, complete share URL, plaintext storage record, or server stack trace in a response or log.

## Current note

### GET `/api/guided-notes/current`

Returns the single current Guided Notes or an empty value.

Success `200`:

~~~json
{
  "currentNote": {
    "id": "opaque-note-id",
    "name": "單元一",
    "sourceTitle": "Google Sheets 文件名稱",
    "importedAt": "2026-11-18T09:00:00.000Z",
    "questionCount": 2,
    "questions": [
      { "number": 1, "text": "題目文字" },
      { "number": 3, "text": "另一題" }
    ]
  }
}
~~~

When empty, return `200` with `{ "currentNote": null }`. Do not return the source share URL, Google API key, answer content, ciphertext, or session internals.

## Import preview and confirmation

### POST `/api/guided-notes/import-previews`

Request:

~~~json
{ "googleSheetsUrl": "https://docs.google.com/spreadsheets/d/..." }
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

No current-note data changes at this stage. Return a validation error for unreadable sources or invalid marker formats; format errors include all recoverable current source locations. A preview is bound to the active teacher session/page, expires after 15 minutes, and is replaced by a newer validation for the same flow.

### POST `/api/guided-notes/import-previews/{previewId}/confirm`

Request:

~~~json
{ "name": "單元一" }
~~~

Validate and trim the name using the 1–100 Unicode-character rule. Use the exact validated in-memory source snapshot and the confirmation-time name; do not reread Google Sheets. If the preview is invalid or expired, return `410 PREVIEW_EXPIRED` and ask the teacher to validate the source again.

After revalidating the teacher session, check `ActivityUseGuard` and atomically create or replace the current note inside the shared mutation coordinator. When an activity feature is integrated, activity start and finish transitions must use that same coordinator so an activity cannot start between the guard decision and the note mutation. Success `200` returns its current note. A name error, activity-use rejection, session failure, or write failure leaves the current note unchanged. A successful confirmation consumes the preview.

### DELETE `/api/guided-notes/import-previews/current`

Discard all pending previews bound to the authenticated teacher page. The client calls this during TeacherPage initialization before presenting the import flow, which invalidates server-side snapshots left behind by a page refresh. This is idempotent and does not affect another page's previews or the current saved note.
Register the static /current route before the dynamic {previewId} route.

### DELETE `/api/guided-notes/import-previews/{previewId}`

Best-effort disposal when the teacher cancels or leaves the import flow. Remove that page's pending preview if it exists. Unknown or already expired preview IDs return an empty success so page cleanup remains safe. On a refresh, TeacherPage initialization calls the `/current` cleanup route before showing the import flow; no preview ID is restored from browser storage.

## Rename

### PATCH `/api/guided-notes/current/name`

Request:

~~~json
{ "expectedNoteId": "opaque-note-id", "name": "新名稱" }
~~~

Update only the name after validation and an active-use check inside the shared mutation coordinator. Activity transitions must use the same coordinator when integrated. `expectedNoteId` must match the current note so a stale page cannot rename a replacement note. Success returns the updated current note. An in-use or stale note returns `409` and changes nothing.

## Delete selected questions

### DELETE `/api/guided-notes/current/questions`

Request:

~~~json
{ "expectedNoteId": "opaque-note-id", "questionNumbers": [3] }
~~~

The client calls this route only after the teacher explicitly confirms the displayed selection. Check activity use and commit within the shared mutation coordinator; future activity transitions must use the same coordinator. The server requires a non-empty set of distinct question numbers belonging to the current note and at least one remaining question. It removes only those questions and their paired answer areas. On success it returns the updated current note; invalid, stale, or active-use cases make no changes.

## Delete the current note

### DELETE `/api/guided-notes/current`

Request:

~~~json
{ "expectedNoteId": "opaque-note-id" }
~~~

The client calls this route only after explicit teacher confirmation. Check activity use and commit within the shared mutation coordinator; future activity transitions must use the same coordinator. The server verifies the expected current note and activity-use guard, then atomically changes the store to empty. Success returns `{ "currentNote": null }`. Canceling or closing the confirmation dialog does not call this route.

## Error codes

| Code | HTTP | Meaning |
|---|---:|---|
| `INVALID_SOURCE_URL` | 400 | URL is blank or is not an accepted Google Sheets link. |
| `SOURCE_NOT_FOUND` | 404 | The document identifier does not resolve to a readable public sheet. |
| `SOURCE_NOT_READABLE` | 403 | Sharing or organizational policy does not permit read access. |
| `SOURCE_UNAVAILABLE` | 503 | Google API timed out or returned a temporary service failure. |
| `INVALID_FORMAT` | 422 | The complete workbook has one or more marker errors. |
| `INVALID_NAME` | 400 | The name is empty, over 100 characters, or contains a line break/control character. |
| `PREVIEW_EXPIRED` | 410 | The preview was discarded, replaced, expired, or does not belong to the active teacher page. |
| `STALE_CURRENT_NOTE` | 409 | The current note changed after the teacher loaded the page. |
| `GUIDED_NOTES_IN_USE` | 409 | An unfinished activity currently uses the note. |
| `INVALID_QUESTION_SELECTION` | 400 | The selection is empty, duplicated, stale, absent, or would delete every question. |
| `STORAGE_UNAVAILABLE` | 503 | The encryption key, encrypted record, or atomic persistence operation is unavailable. |

All messages are Traditional Chinese, actionable, and omit secrets and raw source contents.





