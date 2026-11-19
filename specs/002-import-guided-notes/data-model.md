# Data Model: 002 - 題目匯入

## CurrentGuidedNotes

The one currently available, independently saved Guided Notes snapshot. The store contains either no record or exactly one record.

| Field | Type | Rules |
|---|---|---|
| `id` | opaque string | Server-generated identity; not derived from the display name or source URL. |
| `name` | string | Trimmed, 1–100 Unicode characters, no control characters or line breaks. Captured from the teacher's confirmation form. |
| `sourceDocumentId` | string | Google Sheets identifier parsed from the accepted HTTPS URL; encrypted at rest. The API key and full share URL are never stored. |
| `sourceTitle` | string | Title returned with the same validated source snapshot; encrypted at rest. |
| `importedAt` | timestamp | Server time when the validated snapshot is confirmed and committed. |
| `questions` | `Question[]` | At least one question. Each original question number is unique within the entire source document. |

Invariants:

- Only one current record may exist. A successful confirmation creates it or replaces the whole existing record.
- Validation, invalid name, active-use rejection, storage failure, or authentication failure leaves the existing record unchanged.
- Question count is derived from `questions.length`; no separate mutable counter is stored.
- The imported source is read-only. Later source edits do not alter this snapshot.
- The complete serialized record is AES-256-GCM encrypted before it is written to `data/guided-notes.enc`. Plaintext snapshots, names, question text, source URLs, identifiers, and API keys are not written to logs.

## Question

Represents one parsed Q marker and its matching answer area.

| Field | Type | Rules |
|---|---|---|
| `number` | positive integer | Parsed from the marker; no leading zeros; unique across all worksheets in one source document. Preserve when other questions are deleted. |
| `text` | string | Text inside the Q marker after trimming its outer whitespace; non-empty. Treat as inert text, never as executable instructions. |
| `questionLocation` | `SourceLocation` | Actual source worksheet and cell containing the Q marker. |
| `answerArea` | `AnswerArea` | Exactly one matching A marker; represents a location, not an answer value. |

The teacher's question list is ordered by numeric question number. Deleting a question removes only that question and its paired answer area. At least one question must remain after a partial deletion.

## AnswerArea

| Field | Type | Rules |
|---|---|---|
| `questionNumber` | positive integer | Must equal the parent question number. |
| `location` | `SourceLocation` | Actual source worksheet and cell containing the matching A marker. |

The importer does not infer a correct answer or a student's answer from an A marker.

## SourceLocation

| Field | Type | Rules |
|---|---|---|
| `worksheetTitle` | string | Name returned by Google Sheets for the worksheet containing the marker. |
| `cellAddress` | A1-style address | Computed from the current API response's row and column indexes; never a fixed template coordinate. |

Only the top-left anchor of a merged cell contributes its value and location. A marker may be paired with its counterpart on another row, column, or worksheet.

## ImportValidationPreview

Short-lived, server-memory-only state between source validation and teacher confirmation.

| Field | Type | Rules |
|---|---|---|
| `previewId` | random opaque token | Returned only to the active teacher page; never logged or persisted. |
| `teacherSessionId` | opaque session reference | Must still validate through the 001 session registry. |
| `pageId` | string | Bound to the same active teacher page that requested validation. |
| `snapshot` | in-memory candidate | Parsed source title, document ID, and complete questions/answer locations. Not written before confirmation. |
| `expiresAt` | timestamp | Expires 15 minutes after validation as a design default; expired previews require validation again. |

At most one active preview is retained for the teacher's current import flow. The client keeps the preview token and name draft only in transient component state. Canceling, leaving the import page, replacing the preview with a new validation, or expiry discards it. On page initialization after a refresh, the client clears any preview still bound to that page before showing the import flow. A preview is never restored from browser storage or from the encrypted current-note file.

## ValidationResult and FormatError

ValidationResult is transient and does not become stored Guided Notes unless the whole document passes.

| FormatError field | Type | Rules |
|---|---|---|
| `worksheetTitle` | string | Current worksheet name from the source response. |
| `cellAddress` | string | Actual marker location, or the location of the counterpart when reporting a missing pair. |
| `questionNumber` | positive integer or absent | Include only when recoverable from the malformed or unmatched marker. |
| `reason` | string | Plain Traditional Chinese explanation of the violation. |
| `correctionHint` | string | Action the teacher can take to fix the source. |

The parser collects all recognizable errors in one pass. Invalid source content never creates a preview token and never changes the current note.

## ActivityUseGuard

External dependency supplied by a future activity feature.

| Query | Result | Effect |
|---|---|---|
| Is the current Guided Notes used by an unfinished activity? | Boolean | When true, reject rename, reimport confirmation, partial question deletion, and whole-note deletion. |

Feature 002 does not create or execute activities and does not store completion status or group notes by completion. Tests inject a synthetic guard result; until an activity feature is integrated, the local MVP has no active activity records. When that feature is integrated, activity start/finish transitions must share the current-note mutation coordinator so a new activity cannot race a permitted note mutation.

## Persistent encryption envelope

The encrypted file contains a versioned envelope only:

| Field | Type | Purpose |
|---|---|---|
| `formatVersion` | integer | Identifies the envelope and serialized payload version. |
| `iv` | encoded bytes | Unique random AES-GCM initialization vector per write. |
| `authTag` | encoded bytes | Detects modification or an incorrect key. |
| `ciphertext` | encoded bytes | Encrypted serialized CurrentGuidedNotes or an explicit empty value, so deleting the last note can atomically persist the empty state. |

The Base64 value in `GUIDED_NOTES_ENCRYPTION_KEY` must decode to exactly 32 bytes. Missing/malformed keys or authentication failures make the Guided Notes store unavailable and must not initialize or overwrite an existing file. Temporary writes are serialized within the single Node process; the previous encrypted file remains until a complete temporary file has been successfully renamed into place.



