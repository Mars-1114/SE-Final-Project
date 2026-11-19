# Quickstart: 登入驗證

This guide is for the planned localhost MVP. It describes setup and validation; it does not include implementation code.

## Prerequisites

- Node.js 24.7 or later and npm.
- A browser on the same computer that supports Web Locks API; the app fails closed if this API is unavailable.
- No external database or hosted service.

## Initial setup

1. Install dependencies from the repository root with `npm install`.
2. Create a local `.env.local` file and set a private `DEMO_INITIAL_PASSWORD` value shared by the five synthetic accounts. This is for local testing only; do not reuse a real password, commit the file, or print the value.
3. Run `npm run seed:demo` once. It creates `data/accounts.json` containing five fixed records: `T001`, `S001`, `S002`, `S003`, and `S004`. The password is Argon2id-hashed with a unique salt for each account. The seeder fails if the file already exists.
4. Keep `data/accounts.json` in place. API startup reads it and must not regenerate or overwrite it.

## Run on localhost

Use two terminals from the repository root:

```text
npm run api:dev
npm run dev
```

Open `http://localhost:5173`. The Vite server binds only to loopback and forwards `/api` requests to the Node API on `127.0.0.1:3001`.

## Validate the feature

Run the planned checks:

```text
npm run typecheck
npm run test:run
npm run build
```

Vitest coverage must trace to TC-01–TC-15. It should include server password/account/session tests, API tests, React form tests, and Web Locks page-identity tests for copied tabs, page resume, and fail-closed behavior. API integration tests must use a shared cookie jar for different page IDs, reverse cross-page login response application order for same/different keys, and verify page-named cookie selection and cookie preservation on errors and other-page logins. Real-browser TC-14 and viewport TC-15 checks below are also required. Unit and integration tests generate ephemeral passwords in memory (or set them in the test process environment); do not hard-code, print, or commit plaintext test passwords.

Manual scenarios:

1. Log in with `T001` using the local setup password; confirm the teacher interface and refresh the page. The interface should return as the teacher while the session is valid.
2. Log in with `S001`; confirm the student interface and `G01` assignment. Repeat with `S003` to confirm `G02`.
3. In two tabs, log in as `S001` and then as `S002`. The second successful login replaces the first `G01` session. The first tab receives a server-sent revocation event and returns to login; refresh cannot restore its former session.
4. Repeat with `S003` and `S004` to exercise `G02`. A login for `G02` must not replace an active `G01` session.
5. While `S001` is active, attempt a same-group login with an incorrect password in another tab. It must show the generic credential error and leave `S001` active.
6. Try an unknown ID and a wrong password; confirm both show `帳號或密碼錯誤，請重新輸入。`. Check blank account/password messages separately.
7. Submit two successful same-group logins concurrently. After both finish, only the session installed by the last accepted registry operation may access the student view.
8. Verify `data/accounts.json` has the five fixed IDs, one teacher, two students per group, and hashes only. Restart the API and verify the same records remain. Existing sessions require a new login after the restart.
9. Duplicate an authenticated browser tab (or open the app through a same-origin opener) so the browser initially copies `sessionStorage`. Only one page can hold the exclusive Web Lock for the copied page ID. The other rotates to a fresh ID before session restoration. Because no `auth_session_<pageId>` cookie exists for the new ID, `GET /api/auth/session` must return `401 Unauthorized` and that page must show the login view. Verify it does not fall back to another page’s cookie and the original tab’s cookie and valid session remain unchanged.
10. With an authenticated page, navigate away and return using browser back when BFCache applies. Before showing the authenticated view or enabling actions, the page must reacquire its page-ID lock and revalidate the session. If another page acquired the former lock while it was away, it rotates the ID and requires a new login.

11. In four tabs of one browser profile on the exact same origin, log in as T001, S001, and S003 in the first three tabs. Refresh each, background and resume each, then interrupt/reconnect its event stream (use the browser developer tools network controls). Each page must retain its own role/group. Log in as S002 in tab four: only S001 returns to login; T001 and S003 must still restore and reconnect successfully. Verify HttpOnly cookies have distinct `auth_session_<pageId>` names without copying or logging their values. Automated shared-cookie-jar tests additionally reverse login response arrival order for same/different login keys. Record the browser/version and manual results with the completion report.

12. At 100% browser zoom, use responsive browser tools to set each computer-browser viewport to 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels. Inspect the login form, its validation/error states, the checking and blocked states, and both authenticated role interfaces. The outer document must not scroll horizontally or vertically. If content exceeds the viewport, operate its internal region with mouse and keyboard controls and confirm every label and control remains reachable without hiding or clipping. Touch interaction is not part of acceptance. For an objective check, compare the document scroll width/height with the viewport client width/height in browser developer tools; also exercise the internal region rather than relying on the absence of a scrollbar alone. Record the browser, viewport, state, and result.

For exact field and status behavior, see [auth-api.md](./contracts/auth-api.md); for account and session invariants, see [data-model.md](./data-model.md).
