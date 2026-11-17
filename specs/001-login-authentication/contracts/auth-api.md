# Authentication API Contract

The browser calls the Node.js API through the Vite `/api` proxy. Requests and responses use JSON except for empty responses. Login and session state are server-controlled. No cross-origin API access is part of this MVP.

## Shared rules

- The browser creates a random, non-secret UUID `pageId` and keeps it in `sessionStorage`. Before restoring a session, opening an event stream, or sending a protected request, the client must hold the exclusive Web Lock `auth-page:<pageId>` using `navigator.locks.request(..., { mode: "exclusive", ifAvailable: true }, ...)`. It holds the lock while the document is active. If the lock is unavailable, the page generates and stores a fresh UUID and retries, up to three page IDs. If `navigator.locks` is unavailable or all attempts fail, the client fails closed and shows: `無法安全確認此分頁的登入狀態，請重新整理頁面，或改用支援 Web Locks 的瀏覽器。` The client sends its locked page ID in the `X-Page-Id` header on authenticated requests and in the login body. It is a page binding, not a session credential.
- On `pagehide`, the client closes its event stream, disables authenticated actions, and releases the lock. On `pageshow` (including BFCache restoration), and before allowing actions after the page becomes visible, the client reacquires or confirms the lock and revalidates with `GET /api/auth/session`. It does not expose the authenticated view or send protected requests before both checks complete. A new page that acquires the former ID while another document is suspended becomes its sole owner; if the suspended page later resumes, it rotates to a new ID and must authenticate again.
- The server issues an opaque random session ID only as an HttpOnly cookie named `auth_session_<pageId>` after successful authentication. Use the canonical lowercase UUID page ID in the cookie name; validate it before constructing the name. Each page has its own cookie name, so successful logins from different pages cannot overwrite each other’s credential even when responses arrive out of order. Cookies remain browser-shared; page isolation is enforced by server selection and page binding, not by browser tab scoping. The cookie uses `HttpOnly; SameSite=Lax; Path=/` and an eight-hour maximum age. `Secure` is disabled only for the requested localhost HTTP runtime; it must be enabled if the runtime later moves to HTTPS.
- The cookie is not returned in JSON and is not read by browser JavaScript. Do not put the session ID in a URL, log, or Web Storage.
- For session/protected requests, validate the canonical UUID `X-Page-Id`; for SSE validate the `pageId` query parameter. Select only `auth_session_<pageId>` from the Cookie header, then verify the session ID, stored page binding, expiry, and active login-key mapping. Never select another cookie as a fallback. Missing/invalid page IDs return `400` with `分頁識別無效，請重新整理頁面。`; duplicate cookies with the selected name are rejected with the same error rather than relying on cookie ordering. Missing credentials return `401`. No error response clears cookies.
- Successful login sets or overwrites only the requesting page’s cookie, omits Domain (host-only), and never deletes another page’s cookie. Failed login never writes or deletes cookies. Revoked/expired server sessions are rejected even while their browser cookies remain until their eight-hour Max-Age ends. Do not send cross-page cookie cleanup headers: delayed cleanup responses could delete a newer credential installed for the same page name. The client serializes login attempts within one page; cross-page attempts remain concurrent.
- The server binds the accepted session to the submitted page ID. The browser lock prevents multiple live documents from using the same page ID; a page must own the lock before it calls the session restoration endpoint or opens an event stream.
- All public error text is Traditional Chinese. Do not return account-existence details or password-hash data.

## `POST /api/auth/login`

Authenticate a pre-provisioned account and replace the current active session for its login key only after credentials are valid.

Request:

```json
{
  "accountId": "S001",
  "password": "<entered locally; never logged>",
  "pageId": "<non-secret tab identifier>"
}
```

Success: `200 OK`, sets only the page-named HttpOnly session cookie, and returns the safe identity DTO.

```json
{
  "identity": {
    "accountId": "S001",
    "name": "學生甲（合成資料）",
    "role": "student",
    "groupId": "G01"
  }
}
```

Errors:

- `400 Bad Request` for missing/empty required fields or invalid payload shape. Empty account and password use the specified messages: `請輸入帳號。` and `請輸入密碼。`.
- `401 Unauthorized` for either an unknown account ID or wrong password, always with the same message: `帳號或密碼錯誤，請重新輸入。`.
- A failed request must not create, revoke, or replace any session.
- Do not log the request body, password, or hash.

Validation: `accountId` and `password` must be strings. Trim surrounding whitespace from `accountId`; reject it with `請輸入帳號。` if it is empty after trimming. Do not trim passwords; reject only a zero-length password with `請輸入密碼。`. `pageId` must be a non-empty UUID generated by the client. Reject malformed or oversized payloads without logging their contents.

## `GET /api/auth/session`

Restore the authenticated view on page load, refresh, or page resume. The client calls this only after acquiring its page-ID Web Lock; it does not extend the absolute expiry.

Headers: browser Cookie header and canonical UUID `X-Page-Id`; select only `auth_session_<pageId>`.

Success: `200 OK` with the safe identity DTO.

Errors:

- `401 Unauthorized` if there is no recognized session or its eight-hour expiry has passed. In TC-12, rotating a copied page ID produces a new cookie name with no matching credential, so session recovery returns `401`; it must not fall back to the original page’s cookie or change that page’s cookie/session.
- `409 Conflict` with code `SESSION_REPLACED` if the session was replaced or its page ID does not match. The client returns only that tab to login. The response does not clear any cookie.
- No error response may disclose the identity associated with a different page/session.

## `GET /api/auth/events?pageId=<pageId>`

Open a same-origin Server-Sent Events stream for the current authenticated page. The browser's `EventSource` sends the HttpOnly session cookie automatically. The query parameter contains only the non-secret, collision-resolved page ID; never put the session ID or password in the URL.

- The server selects `auth_session_<pageId>` using the validated query UUID, then validates its session ID, expiry, active login-key mapping, and page binding before opening the stream. The same validation errors apply as for session recovery; no custom header is required from EventSource.
- On successful same-key login, the registry sends `event: session-revoked` to the previous session's stream and closes it.
- At the eight-hour deadline, the server sends `event: session-expired` and closes the stream.
- The client closes its `EventSource`, clears that page's authenticated UI state, and returns to login on either event. Neither the client nor the error/event response deletes another page’s cookie; cookies expire through their browser Max-Age and server-side validity checks remain authoritative.
- If the stream disconnects for another reason, the client revalidates with `GET /api/auth/session`; the server remains authoritative and rejects revoked sessions on every protected request.

## Protected API behavior

Every route that requires login selects only the cookie named for the validated `X-Page-Id` and validates its session ID, expiry, active state, and page binding before using the identity. A revoked, expired, or mismatched session is rejected even if the client still displays an authenticated page. The current MVP has no quiz or other protected business operations.

## Login-key behavior

- Teacher account `T001` uses `teacher:T001`.
- A student assigned to `G01` uses `student-group:G01`; a student assigned to `G02` uses `student-group:G02`.
- Session replacement takes place only after successful password verification. The in-memory registry's synchronous replacement operation is the acceptance point for concurrent successful logins.
