# Quickstart: 002 - 題目匯入

This guide describes the planned localhost setup and acceptance checks for Guided Notes. It does not include implementation code. Follow 001's login setup first; no Guided Notes is created until a teacher validates a public source and confirms its name.

## Prerequisites

- Node.js 24.7 or later and npm.
- The existing 001 localhost app and its synthetic teacher login.
- A Google Cloud API key with the Google Sheets API enabled and restricted to that API. Store it in the server's untracked `.env.local`; never place it in browser code or a shared URL.
- A Google Sheets source that permits anyone with its link to view it. Private sheets and teacher Google OAuth are outside this MVP.
- A private 32-byte encryption key. The decoded key must be exactly 32 bytes and is required to read or save the encrypted current note.

## Initial setup

1. Install dependencies from the repository root with `npm install`.
2. Copy `.env.example` to `.env.local` if it does not already exist. Preserve the 001 `DEMO_INITIAL_PASSWORD` setting used by the demo account seeder.
3. Generate a storage key locally with Node.js:

   ```text
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
   ```

   Put the resulting Base64 value in `.env.local` as `GUIDED_NOTES_ENCRYPTION_KEY`. Do not commit `.env.local`, paste the value into this guide, or print it in application logs. If this key is lost or changed, the existing encrypted Guided Notes cannot be read; the app must fail closed and retain the file for recovery.
4. Put the restricted Google API key in `.env.local` as `GOOGLE_SHEETS_API_KEY`. Keep both secrets server-side and out of `.env.example` except for empty variable-name placeholders.
5. If setting up the repository for the first time, run `npm run seed:demo` once using the private demo password from 001. The seeder creates the synthetic 001 accounts; it does not create or reset Guided Notes.

Required local variables (values are private and must not be committed):

```text
DEMO_INITIAL_PASSWORD=<existing 001 local setup value>
GOOGLE_SHEETS_API_KEY=<restricted Google Sheets API key>
GUIDED_NOTES_ENCRYPTION_KEY=<Base64 encoding of exactly 32 random bytes>
```

The Google source must use HTTPS on the accepted Google Sheets host and document path. Source authorization is determined by Google sharing settings; supplying a link never grants private access. See Google's [credential guidance](https://developers.google.com/workspace/guides/create-credentials) and [Sheets API `spreadsheets.get`](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get).

## Run on localhost

Use two terminals from the repository root:

```text
npm run api:dev
npm run dev
```

Open `http://localhost:5173` and sign in as the existing teacher account. Vite binds to `127.0.0.1:5173` and proxies `/api` requests to Express on `127.0.0.1:3001`. Both Guided Notes and auth API requests use the 001 page ID and matching page-specific HttpOnly session cookie.

## Planned automated checks

Before implementation is complete, run and report each exact command and result:

```text
npm run typecheck
npm run test:run
npm run build
```

Test cases must trace to [spec.md](./spec.md): TC-01–TC-09 and TC-E01–TC-E16. Use synthetic workbooks for malformed values, moved markers, multiple worksheets, merge ranges, long content, and boundary question counts. Never include real student data, secrets, API keys, or private source URLs in fixtures, logs, or test output. Inject the source reader, activity-use guard, and file location/key in tests so network calls and real sensitive data are not required. Use a temporary directory and synthetic 32-byte key for persistence tests.

## Manual acceptance scenarios

1. **Import the supplied sample**: Use a copy of the supplied workbook in a publicly readable Google Sheet. Confirm all six Q/A markers pair by question number, the Google document title is the default name, and the preview shows six questions. The sample's current columns, merged layout, and sheet name are observations only; they must not control the parser.
2. **Verify position independence**: Create equivalent synthetic documents with Q/A markers in different rows, columns, and worksheets; insert arbitrary blank rows and columns, move the title, reorder sheets, and include empty worksheets. Confirm the same question numbers, text, and answer-area pairing. Include a cross-sheet pair, a pair where A appears before Q, and nonconsecutive question numbers.
3. **Verify source validation**: Try an empty or non-Sheets URL, unsupported host/scheme, missing identifier, unreadable/private document, unavailable API, empty workbook, malformed markers, duplicate markers, unmatched Q/A markers, zero/leading-zero/noninteger numbers, and empty question text. Check the actionable Traditional Chinese message and live worksheet/cell locations. An invalid reimport must preserve the prior name and questions.
4. **Verify confirmation snapshot**: Validate a document, note its displayed title and question count, then change its source title/questions or remove sharing before confirmation. Confirm that the exact earlier validated snapshot and the name entered at confirmation time are saved. Confirming must not trigger a second source read.
5. **Verify draft disposal**: With an existing note, validate a different source and edit the name. Refresh, then repeat by leaving the import page and returning. Each time, confirm that only a new validation in the new flow can be confirmed, the draft is gone, and the saved note is unchanged. In the integration suite, delay the old source response until the new validation completes and verify the old response cannot restore or replace the preview.
6. **Verify singleton replacement and edits**: Import a second valid document and confirm the former document is replaced rather than added as a second note. Rename the current note, delete one question from a multi-question note, and reload. Confirm surviving question numbers are not renumbered, deleted Q/A metadata is removed, and only the newest imported version exists. Reimport the original source and confirm the full source snapshot replaces the edited copy.
7. **Verify explicit deletion**: Cancel whole-note deletion and confirm there is no change. Confirm deletion and check the empty state permits a new import. Try deleting no question, a stale question, every question, or the final question; each request must be rejected without partial changes and the final-question UI must direct the teacher to whole-note deletion.
8. **Verify authorization and activity protection**: Repeat read and mutation attempts while logged out, as a student, and from an expired or replaced teacher page; none may read or change teacher data. Use an injected active activity to reject rename, overwrite, question deletion, and whole-note deletion. Turn the guard off and confirm those operations can proceed. Ensure other student-group sessions and any activity records remain unchanged.
9. **Verify persistence and safe failure**: After import, rename, and partial deletion, refresh, sign in again, and restart the API. Confirm the latest saved name/questions remain. Inspect the store only in a controlled test to confirm it contains an authenticated ciphertext envelope and not plaintext question data. With a wrong/missing key or simulated write/replace failure, confirm the app reports an actionable error and the previous file and current note remain intact.
10. **Verify viewport and overflow**: All users are assumed to operate on a computer. At 100% zoom, check import input, preview, current note/list, rename, delete confirmations, empty state, long questions, long located errors, and active-use errors in computer-browser viewports of 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels. The outer page must not scroll; every overflowing row, error, label, and control must remain reachable through operable internal regions with mouse and keyboard. Touch interaction is not part of acceptance. Do not accept hiding or clipping as overflow handling.

11. **Time the 100-question import (SC-003 / TC-01)**: Prepare a readable synthetic Google Sheet containing exactly 100 valid Q/A pairs. Open the ready import form with a valid teacher session. Start the timer when the teacher starts typing or pasting the link. Include source validation wait, editing the name, and confirming the import. Stop when the teacher identifies the saved name and 100 questions in the success result. Record elapsed seconds and pass if the time is at most 120 seconds. Record source failures separately and rerun with a readable source.

Record the browser/version, source type (sample or synthetic), tested viewport, test command and result, SC-003 elapsed seconds and pass/fail, and any failure or deviation in the implementation completion report. Run browser acceptance after review-driven code fixes. Rerun affected cases after any later fix and record the result for the final code, including a new SC-003 timing if the timed flow changed. For exact expected behavior and traceability, use [spec.md](./spec.md), [guided-notes-api.md](./contracts/guided-notes-api.md), and [data-model.md](./data-model.md).

