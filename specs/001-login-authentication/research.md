# Research: 登入驗證

## 1. Client and local server topology

**Decision**: Build one Vite React TypeScript client and one Express Node.js API in this repository. Bind the Vite and API servers to loopback only. During development Vite proxies `/api` to the API, keeping browser requests same-origin.

**Rationale**: Vite provides a React TypeScript starter and local development server. The Vite server configuration exposes an explicit host option, so the app can listen on `127.0.0.1` rather than accepting LAN traffic. A same-origin proxy avoids a separate browser CORS configuration and lets the API set its session cookie on the app origin.

**Alternatives considered**: A separate frontend/backend repository would duplicate setup and types for this small MVP. Binding to `0.0.0.0` would expose a local classroom demo to the network without a requirement to do so. A hosted backend or database is outside the request.

**Sources**: [Vite Getting Started](https://vite.dev/guide/), [Vite server options](https://vite.dev/config/server-options).

## 2. React, TypeScript, Tailwind CSS, and Vitest

**Decision**: Use the official Vite React plugin, TypeScript for both client and server, Tailwind CSS v4 through `@tailwindcss/vite`, and Vitest using the Vite configuration. Keep server tests in Node and use jsdom for DOM/form tests.

**Rationale**: The choices match the user's requested stack. Vite supports React Fast Refresh and TypeScript transpilation, but does not type-check TypeScript, so the build/check scripts must run `tsc` separately. Tailwind's current Vite integration uses a dedicated Vite plugin and a CSS import. Vitest uses Vite configuration and supports separate browser-like test environments.

**Alternatives considered**: Tailwind v3/PostCSS adds configuration that is unnecessary for this Vite app. A separate test runner would create another configuration surface. Browser automation is not required for this MVP; real-browser manual multi-tab acceptance checks remain mandatory in addition to service, API, and form tests.

**Sources**: [React TypeScript guide](https://react.dev/learn/typescript), [Vite features](https://vite.dev/guide/features), [Tailwind CSS with Vite](https://tailwindcss.com/docs/installation/using-vite), [Vitest guide](https://vitest.dev/guide/), [Vitest test environments](https://vitest.dev/config/environment).

## 3. Password hashing and runtime baseline

**Decision**: Require Node.js 24.7 or later and use the asynchronous built-in `node:crypto` Argon2id API. Store an algorithm/parameter-tagged hash with a unique random 16-byte salt for each account. Use Argon2id parameters of 19 MiB memory, 2 passes, 1 lane, and a 32-byte output. Compare derived values with a fixed-time comparison after verifying equal lengths. The MVP has no p95 login latency acceptance target.

**Rationale**: OWASP recommends Argon2id for new password storage and lists 19 MiB, two passes, and parallelism one as a minimum configuration. Node's v24.7+ crypto API includes asynchronous Argon2 and random salt inputs, avoiding an additional hashing package and native add-on. Hashing occurs only in the server process; JSON and API responses never contain plaintext passwords.

**Alternatives considered**: Node's built-in scrypt is appropriate when Argon2id is unavailable, with OWASP's recommended work factors. It is not selected because the app can require the Node 24.7+ runtime and use the preferred Argon2id algorithm directly. Fast general-purpose hashes such as SHA-256 are not password-storage algorithms.

**Sources**: [Node.js v24 Crypto API](https://nodejs.org/download/release/v24.22.1/docs/api/crypto.html#crypto-argon2algorithm-parameters-callback), [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).

## 4. Persistent JSON accounts and fixed local roster

**Decision**: Store the account roster at `data/accounts.json`. A one-time `seed:demo` command creates exactly one teacher and two groups of two students using stable IDs (`T001`, `S001`, `S002`, `S003`, `S004`) and synthetic names. The five synthetic accounts share a local-only initial test password. The command reads `DEMO_INITIAL_PASSWORD` from an untracked local environment file, hashes it separately with a random salt for each row, and writes only hashes. It fails if the file already exists; server startup reads and validates the file but never resets it. The file persists across server restarts and is excluded from Git because it holds credential hashes.

**Rationale**: The stable roster meets the request for permanent test data without checking raw passwords into the repository. First-run creation is explicit, and refusing to overwrite an existing file prevents a restart from destroying the dataset. The server account loader validates the JSON shape and unique IDs, and never serves the password-hash field to the browser.

**Alternatives considered**: Generating a random roster at every startup violates stability. Committing known plaintext credentials violates the project's sensitive-data rule. A database would add operational setup for five immutable MVP accounts. A checked-in hash file would bind the roster to an undisclosed fixed password and make safe rotation awkward.

**Sources**: [Node.js Crypto API](https://nodejs.org/api/crypto.html), [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).

## 5. Session state, replacement, refresh, and per-tab identity

**Decision**: Keep active session records in server-side maps in the single Node process. The browser receives only an opaque cryptographically random session ID in a page-named `auth_session_<pageId>` cookie with `HttpOnly`, `SameSite=Lax`, `Path=/`. The page ID is a canonical lowercase UUID. The browser shares all cookies across tabs, so the server selects only the cookie named for the validated page ID and verifies the stored binding, expiry, and active login key. Missing selected cookies never fall back to another page’s credential. Distinct cookie names preserve independent teacher/group sessions in one browser and prevent reversed cross-page response arrival from overwriting the latest accepted session credential. Failed login and session errors do not alter cookies; successful login writes only its own page-named cookie and leaves all other cookies unchanged until browser expiry. Cross-page cleanup headers are forbidden because a delayed response could delete a newer cookie with that page name. Client login attempts are serialized per page. Each page has a non-secret random page ID in `sessionStorage` and sends it in `X-Page-Id`; the server binds the session to that ID. Since browsers may copy `sessionStorage` when opening or duplicating a tab, `PageIdentityManager` acquires an exclusive Web Lock named `auth-page:<pageId>` before any session restoration, event stream, or protected request. It requests the lock with `ifAvailable: true` and holds it for the active document lifetime. If another page already holds the lock, the new page generates and stores a fresh UUID page ID and retries with that ID, up to three IDs. If `navigator.locks` is unavailable or all attempts fail, the manager fails closed: it does not restore a session and shows a Traditional Chinese browser-support error. The page ID and lock name are not credentials.

On `pagehide`, the client gates the authenticated UI and protected requests, closes its event stream, and releases its lock. On `pageshow` (including BFCache restoration), it reacquires a lock before calling `/api/auth/session`; if another page acquired the old ID while it was suspended, the resumed page rotates to a fresh ID and must authenticate again. When a page becomes visible, it revalidates the session before enabling protected actions. The app calls `/api/auth/session` on load, refresh, and resume. While authenticated, it opens `/api/auth/events` as a same-origin `EventSource`; the server sends `session-revoked` or `session-expired` and the client closes the stream and returns that page to login without deleting any cookies or changing other pages’ UI. Protected requests are validated server-side and rejected immediately after revocation. Sessions have an eight-hour absolute expiry; refresh does not extend it. A server restart clears sessions and requires login again.

After password verification completes, the service synchronously replaces the active session for the login key: `teacher:<accountId>` for the teacher or `student-group:<groupId>` for a student. In that same non-async registry operation it revokes the previous record and stores the new record. A failed credential check never calls the replacement operation. In the single Node process, the synchronous map update is the linearization point for nearly concurrent successes; the last successful request accepted by that operation remains active.

**Rationale**: Server-side session state permits immediate revocation and refresh-time validation. An HttpOnly cookie keeps the session secret out of browser JavaScript and Web Storage. The exclusive per-page Web Lock prevents two live documents from using a copied `sessionStorage` page ID without relying on a response timeout; a resumed page reacquires the lock before enabling its authenticated view. Web Locks is available in secure contexts, and localhost is treated as a secure context by browsers. The app fails closed if the API is unavailable. Server-sent events match the sequence diagram's immediate revocation to the previous page; server validation remains authoritative if a stream disconnects. The absolute limit caps long-lived sessions while avoiding a sliding-expiry mechanism during a classroom activity.

**Alternatives considered**: A single shared session cookie is rejected because different-group login overwrites another tab’s credential and breaks refresh recovery; page binding alone cannot prevent that overwrite. Storing a session token in `localStorage` or `sessionStorage` makes it readable to JavaScript and does not meet the cookie-based session guidance. Using `sessionStorage` alone for page identity is rejected because a browser can initially copy it into a new tab. BroadcastChannel claim rounds were rejected as the ownership primitive because an absent response cannot distinguish no other page from a suspended page, and a timeout cannot make that distinction. Web Locks provides exclusive same-origin ownership. Unsupported browsers fail closed rather than falling back to an ambiguous claim round. Periodic polling is rejected for revocation notification because it delays the previous page's visible sign-out and differs from the sequence diagram. A stateless JWT makes per-account/group revocation and the concurrency edge case needlessly complex. A persistent or distributed session store is unnecessary for one localhost process. The in-memory session limitation is explicit: this design is not for clustered or multi-host deployment.

**Sources**: [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html), [Express session middleware](https://expressjs.com/en/resources/middleware/session/), [Express security best practices](https://expressjs.com/en/advanced/best-practice-security/), [MDN Set-Cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie), [MDN sessionStorage](https://developer.mozilla.org/en-US/docs/Web/API/Window/sessionStorage), [MDN server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events), [MDN Web Locks API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API), [MDN Secure Contexts](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts).

## 6. Generic login errors and account privacy

**Decision**: Return the same user-facing Traditional Chinese message for an unknown ID and an incorrect password. Never return role, group, account existence, hashes, or submitted credentials on a failed attempt; redact request bodies in logs.

**Rationale**: This preserves FR-004/FR-009 and avoids revealing whether an ID is registered. Field-level empty-value errors remain distinct and actionable as specified.

**Alternatives considered**: Detailed “unknown account” messages make diagnosis easier but disclose account existence and conflict with the specification.

## 7. Test strategy

**Decision**: Use Vitest for unit and API integration tests. Use Node for password, file-store, session-registry, and Express tests; use jsdom and React Testing Library for the login form and Web Locks page-identity manager. Tests map to TC-01–TC-15, including lock contention, fail-closed behavior, page lifecycle resume, viewport layout states, and a shared cookie jar for teacher/G01/G02 sessions. API tests apply Set-Cookie updates in deliberately reversed cross-page response order; test both unrelated login keys and same-key replacement. Real-browser acceptance includes multi-tab refresh, background-resume, SSE reconnect, and the four viewport baselines because mocked locks and isolated HTTP clients cannot demonstrate browser cookie sharing or rendered overflow behavior. Generate test-only passwords at runtime in memory or inject them through the test process environment; do not hard-code plaintext passwords in fixtures or print them in test output/logs. Seed-script tests set their environment value in memory and use temporary account files. The existing task list was not changed in this documentation update; TC-15 still requires an implementation task.

**Rationale**: Vitest shares the Vite toolchain while supporting Node and DOM environments. Vite does not type-check TypeScript, so type checking is a separate command and is not substituted by tests. Ephemeral test passwords preserve coverage of real hashing and seeding paths without adding credentials to the repository.

**Alternatives considered**: Browser automation would be an additional dependency; use explicit manual browser acceptance checks for TC-14 alongside automated shared-cookie-jar integration tests. Automation can replace the manual checks later if the browser scenarios remain covered.

**Sources**: [Vitest guide](https://vitest.dev/guide/), [Vitest configuration environments](https://vitest.dev/config/environment), [Vite TypeScript features](https://vite.dev/guide/features).

## 8. Viewport containment and internal overflow

**Decision**: Use 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels at 100% browser zoom as representative computer-browser viewport sizes, including narrow and short windows. Across login, checking, error, blocked, teacher, and student states, the outer document must not scroll in either axis. If content exceeds the available area, keep it in an operable internal region reachable by mouse and keyboard; do not hide or clip content. All users are assumed to operate the application on a computer, and touch interaction is not an acceptance requirement.

**Rationale**: These representative widths cover the narrow, intermediate, and desktop layouts, while the shorter desktop height exercises vertical overflow. A page-level scroll would violate the viewport requirement; hiding overflow would make content unreachable. The acceptance cases therefore check both the outer document boundary and access to all internal content.

**Alternatives considered**: Allowing the document to scroll would fail the specified viewport behavior. Applying `overflow: hidden` without an internal, operable overflow region could clip content and controls, so it is not an acceptable overflow strategy.
