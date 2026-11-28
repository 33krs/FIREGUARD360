# Invitation page: the link in the email can be used

Branch: `feat/invitation-page` from `main` (`676f2fe`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration --browser`

## Specs

- S1: `GET /invitacion`, with its script and styles, is served by the API itself, publicly, whenever login is enabled (the outbox key is not needed).
- S2: The page reads the token after `#`, removes it from the address bar and never sends it in a URL.
- S3: "Crear mi cuenta" asks the password twice (8 to 128 characters) and calls `accept-new`.
- S4: "Ya tengo cuenta" asks email and password, logs in, accepts, and then ends that session.
- S5: Failures are explained: the invitation cannot be used (expired, already used, or the person has an account: suggest "Ya tengo cuenta"), wrong email or password, too many attempts, no connection, and a link without a token. Page texts are in neutral Spanish, addressing the person as "usted".
- S6: Strict headers: nothing external, cannot be framed, not cached, no referrer.
- S7: On SIGTERM or SIGINT the API waits for the send in progress and records it, closes open connections and exits, within 25 seconds at most; repeated signals are ignored. (The limit is an assumption added after verification.)
- S8: Out of scope: showing the organization or role, password recovery, a frontend framework. No new dependency, no migration, no change to how invitations are accepted.

## Tasks

- T1 [S1-S6] inline — complete — the page; high-risk item 2; commits `84804b5` (shared SMTP test server), `b0f6c88`
- T2 [S7] inline — complete — shutdown waits for the send; high-risk item 5; commit `b37cec0`

## Log

- L1: User: "si, diseñá" (design the accept page), then "si" (implement it on a new branch, without publishing).
- Engram mirror pending: memory writes are blocked by the auto mode check.
- Evidence: before the page, the page and route-sweep tests failed with 404, and the restart test showed the process dying in the middle of a send. With the page and Nest shutdown hooks, integration with browser passed 24/24 and unit tests 70 with 1 skipped.
- Verification (independent): S1-S6 and S8 met; one blocker, S7: with Nest shutdown hooks the process could stay alive for ever (a silent or half-sent connection, a busy keep-alive connection, a database that never answers), and a second signal was ignored. The new stop tests reproduced it before the fix.
- Correction: our own signal handling with a 25 s limit and `forceCloseConnections`; the exit code after an orderly stop is now 0.
- Known limits from verification, not changed: closing or reloading the tab between login and logout leaves that session; if logout fails the page still reports success; `/invitacion/` with a trailing slash does not load the script; the browser's history keeps the link as opened; the API still accepts requests while waiting for the send.
- Recheck (independent): the first blocker is resolved; integration with browser 24/24 and unit tests 70 with 1 skipped after the correction. New blocker B2, caused by the correction: through `pnpm start`, one Ctrl+C or a process group signal reaches `node` twice about 1 ms apart, so the "second signal" ends the process and the send in progress is not recorded. Confirmed by the parent: one group SIGINT through `corepack pnpm start` is received twice.
- Known limits from the recheck: requests in flight are cut when connections close; a send whose phases add up beyond 25 s is not recorded and is retried after 5 minutes.
- Decision (2026-11-28), user chose for B2: "Quitar la segunda señal (Recommended)". Second correction: repeated signals are ignored. The new test (the same signal twice, 20 ms apart) failed before it.
- Recheck of B2 (independent): resolved, S7 met. One Ctrl+C through `pnpm start` in a real terminal and group signals recorded the send; a mute database still ends at the limit despite repeated signals.
- Further known limit: in an interactive shell, a third Ctrl+C makes pnpm exit while `node` finishes in the background; with pnpm as the terminal's own command, the hang-up then ends `node` without recording the send.
- Final checks: the stop tests moved to `scripts/fixtures/shutdown-probe.cjs`. The page-only commit passed alone (integration with browser 24/24, unit tests 70 with 1 skipped); with the stop commit, integration with browser 25/25, unit tests 70 with 1 skipped, typecheck, architecture, eslint on the changed paths and prettier clean.
- Native review (granted by the user; risk, resilience and reliability lenses; range `676f2fe..6b41399`, high, 1208 lines): approved and acknowledged, lineage `review-fd3836fc5b309601`. No blocking findings, no correction. Open findings:
  - A failed logout is ignored and the page still reports success, leaving a session on that browser (the session cookie lasts 90 days); no test makes logout fail. Follow-up before SMTP is enabled in production.
  - A stop cuts requests in flight: an acceptance can commit while the page reports a connection failure, and a retry says it was already used. No test covers it.
  - A 429 from `accept` would show the generic message (the route has no rate limit today).
  - The mute-database stop test is timed against the 25 s limit and adds about 25 s to each integration run.
- L2: User: "si" (2026-11-28: push and open one pull request, accepting that it exceeds about 400 changed lines). That pull request holds `84804b5`, `b0f6c88`, `b37cec0`, `6b41399`, `75a4b26` and this record.
