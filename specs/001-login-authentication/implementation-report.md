# Implementation Completion Report: 登入驗證

**Date**: 2026-11-17  
**Feature**: `001-login-authentication`

## Convergence fixes

- Replaced the login page slogans `CLASSROOM ACCESS` and `LEARN TOGETHER` with `課堂登入` and `一起學習`. The rendered login and student views were checked, and the client source was scanned for remaining untranslated interface strings. Checking, blocked, teacher, and student states are covered by the client tests.
- Added App-level coverage for copied page IDs, session-recovery `401`, lock contention, page lifecycle recovery, stale login callbacks, revocation and expiry events, and event-stream disconnects. Page identity tests cover reacquisition on the same manager and a lock granted after `pagehide`.
- Invalidated pending page-ID acquisition when a page leaves. A delayed lock grant is released without claiming ownership. App session recovery, stream handling, and login callbacks now check the active page generation and lock ownership.
- Aligned TypeScript with the planned 5.x toolchain: `package.json` requests `^5.9.3` and `package-lock.json` resolves `5.9.3`.

## Verification

| Command or scenario | Result |
|---|---|
| `npm run typecheck` | Passed |
| `npm run test:run` | Passed: 5 test files, 37 tests |
| `npm run build` | Passed: server type-check and Vite production build |
| `git diff --check` | Passed |
| Browser: refresh | S002 remained authenticated in G01 |
| Browser: copied tab | Duplicate returned to login; original S002/G01 page remained authenticated |
| Browser: page resume | User confirmed the page restored normally after resuming |
| Browser: event-stream reconnect | User confirmed reconnection worked normally |
| Browser: repeated login for the same group | User confirmed the expected replacement behavior |

The user confirmed the manual browser scenarios were completed successfully. Automated tests cover TC-12 and TC-13 lifecycle cases, including lock contention, recovery gating, and session events.

## Architecture review

The implementation remains aligned with `diagrams/login-components.puml`, `diagrams/login-classes.puml`, and `diagrams/login-sequence.puml`. These fixes refine the existing page lock, lifecycle, and recovery flow without adding components or changing the diagrammed responsibilities; no diagram regeneration was needed.

## Constitution v1.2.0 documentation update (2026-11-18)

The viewport-fit and reachable-overflow principle is now reflected in `spec.md`, `plan.md`, `research.md`, `quickstart.md`, and `checklists/requirements.md`. The feature specifies four CSS-pixel viewport baselines and adds FR-013, EC-10, SC-006, and TC-15. The account data model and authentication API contract are unaffected by this presentation constraint.

At the time of this documentation-only update, `tasks.md` and application source were intentionally unchanged per the user's scope, and viewport acceptance was still pending. The follow-up below records the later implementation and verification.

## Constitution v1.2.0 viewport implementation follow-up (2026-11-18)

- Updated `src/client/App.tsx` and `src/client/styles.css` so the application shell and document root fit the viewport. Login, status, teacher, student, and introductory content stay in one named, keyboard-focusable internal scroll region; the introduction is retained at narrow widths and excess content is not clipped.
- Added `tests/unit/client/viewport-layout.test.tsx` for login, empty-field validation, credential errors, checking, blocked, teacher, and student states. The internal region's accessible name, focusability, and key controls are checked in each state.
- The user manually completed the TC-15 matrix in Firefox and Opera GX and confirmed it passed. Per the user's direction, the versions used are the current installed browser builds: Firefox 159.0.1 and Opera GX 139.0.6053.63. These versions were read from the installed executable metadata on 2026-11-18. Results below reflect the user's confirmation; all six states are login, validation/error, checking, blocked, teacher, and student.

| Browser | Version | Viewport (CSS px, 100% zoom) | Six TC-15 states | Result |
|---|---|---:|---|---|
| Firefox | 159.0.1 | 390×844 | Login, validation/error, checking, blocked, teacher, student | PASS — no page scroll; internal overflow operable; no hidden or clipped content |
| Firefox | 159.0.1 | 768×1024 | Login, validation/error, checking, blocked, teacher, student | PASS — no page scroll; internal overflow operable; no hidden or clipped content |
| Firefox | 159.0.1 | 1280×720 | Login, validation/error, checking, blocked, teacher, student | PASS — no page scroll; internal overflow operable; no hidden or clipped content |
| Firefox | 159.0.1 | 1280×600 | Login, validation/error, checking, blocked, teacher, student | PASS — no page scroll; internal overflow operable; no hidden or clipped content |
| Opera GX | 139.0.6053.63 | 390×844 | Login, validation/error, checking, blocked, teacher, student | PASS — no page scroll; internal overflow operable; no hidden or clipped content |
| Opera GX | 139.0.6053.63 | 768×1024 | Login, validation/error, checking, blocked, teacher, student | PASS — no page scroll; internal overflow operable; no hidden or clipped content |
| Opera GX | 139.0.6053.63 | 1280×720 | Login, validation/error, checking, blocked, teacher, student | PASS — no page scroll; internal overflow operable; no hidden or clipped content |
| Opera GX | 139.0.6053.63 | 1280×600 | Login, validation/error, checking, blocked, teacher, student | PASS — no page scroll; internal overflow operable; no hidden or clipped content |

## Final diagram review

The viewport changes add layout behavior within the existing login page and role interfaces. They do not change the authentication components, class responsibilities, or login/session sequence represented by `diagrams/login-components.puml`, `diagrams/login-classes.puml`, and `diagrams/login-sequence.puml`. The final implementation remains aligned with those diagrams; no PlantUML or PNG changes were necessary.

## Viewport follow-up checks

| Command | Result |
|---|---|
| `npm run typecheck` | PASS — client and server TypeScript checks completed with exit code 0. |
| `npm run test:run -- tests/unit/client/viewport-layout.test.tsx` | PASS — 1 test file, 6 tests. |
| `npm run test:run` | PASS — 6 test files, 43 tests. The sandbox-only run could not connect to the API test's ephemeral localhost port (`EACCES`); rerunning with localhost test networking allowed passed. |
| `npm run build` | PASS — server TypeScript check and Vite production build completed with exit code 0. |

## T032 narrow-header follow-up (2026-11-18)

- The “本機安全登入” badge is now rendered at narrow widths with compact spacing, and the viewport regression test checks it is present, belongs to the banner, and is not hidden in login, error, checking, blocked, teacher, and student states. `npm run test:run -- tests/unit/client/viewport-layout.test.tsx` passes 7 tests.
- After T032, `npm run typecheck` passed, `npm run test:run` passed 6 files / 44 tests, and `npm run build` passed.
- The user restored and manually rechecked the 390×844 view in Firefox 159.0.1 and Opera GX 139.0.6053.63. The badge was visible in both browsers and the outer document had no scrolling. Browser screenshots were unavailable through CUA, so this result is recorded as the user's manual confirmation.

## T034 post-T032 header visibility confirmation (2026-11-19)

The user manually confirmed that “本機安全登入” displays at all four TC-15 viewport sizes in Firefox 159.0.1 and Opera GX 139.0.6053.63 for every reproducible state. The blocked state could not be triggered normally and is recorded as **NOT RUN**, not as a pass. These are user-reported results; no screenshots were captured. The earlier T029 matrix remains the evidence for no-document-scroll and operable internal overflow across the full original viewport/state matrix. The separate T032 entry above records the post-change no-document-scroll check at 390×844 in both browsers.

| Browser | Version | Viewport (CSS px) | Post-T032 header result |
|---|---|---:|---|
| Firefox | 159.0.1 | 390×844 | PASS — visible in login, validation/error, checking, teacher, and student states; blocked NOT RUN (could not trigger normally) |
| Firefox | 159.0.1 | 768×1024 | PASS — visible in login, validation/error, checking, teacher, and student states; blocked NOT RUN (could not trigger normally) |
| Firefox | 159.0.1 | 1280×720 | PASS — visible in login, validation/error, checking, teacher, and student states; blocked NOT RUN (could not trigger normally) |
| Firefox | 159.0.1 | 1280×600 | PASS — visible in login, validation/error, checking, teacher, and student states; blocked NOT RUN (could not trigger normally) |
| Opera GX | 139.0.6053.63 | 390×844 | PASS — visible in login, validation/error, checking, teacher, and student states; blocked NOT RUN (could not trigger normally) |
| Opera GX | 139.0.6053.63 | 768×1024 | PASS — visible in login, validation/error, checking, teacher, and student states; blocked NOT RUN (could not trigger normally) |
| Opera GX | 139.0.6053.63 | 1280×720 | PASS — visible in login, validation/error, checking, teacher, and student states; blocked NOT RUN (could not trigger normally) |
| Opera GX | 139.0.6053.63 | 1280×600 | PASS — visible in login, validation/error, checking, teacher, and student states; blocked NOT RUN (could not trigger normally) |
