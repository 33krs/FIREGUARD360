# Login exposure: open the login behind a per-address limit, with logout

Branch: `feat/login-exposure` from `main` (`fe0e354`) | Delivery: ask-on-risk (forecast about 450 changed lines) | Runner: `corepack pnpm test`, `corepack pnpm test:integration`
T-S3/S4 gap found when reviewing `odd/tasks/phase-1-identity.md`.

## Specs

- S1: `POST /api/v1/logout` ends the current session in the database and clears the cookie. It needs a valid session and the trusted origin. Other sessions of the account stay.
- S2: Login accepts 10 requests per minute per client address, then answers 429. Assumption: the number was proposed with the design.
- S3: No proxy is trusted unless `TRUSTED_PROXIES` lists its addresses or subnets, so a client cannot choose its address with a header. An invalid value disables login with a warning, as an invalid `APP_PUBLIC_URL` does.
- S4: Login becomes a public route, in the same commit as S2 and S3, so it is never open without them.
- S5: Out of scope: invitations, mail, password reset, ending all sessions, deployment. Limits: the counter lives in memory, per instance; behind a proxy that is not listed, all users share one counter.

## Tasks

- T1 [S1] inline — complete (bd06375) — logout; high-risk item 2
- T2 [S2-S4] inline — complete — limit, trusted proxies and public login; high-risk item 2

## Log

- L1: User: "diseñar el plan?" (design before code); "todavia no lo se" (what will sit in front of the application); "si" (implement the proposed design on a new branch, without publishing).
- Order changed from the proposed one (limit, logout, open): logout first, then the limit together with opening, so no commit has an open login without its limit.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- T1 evidence: the probe against the real application failed first (404), then passed; typecheck, architecture, eslint on changed paths, format and integration passed; `corepack pnpm test` 57 passed, 1 skipped. The guard and logout now read the cookie with the same function.
- T2 evidence: the unit tests and the probe failed first (login answered 403), then passed. Root typecheck failed once because the Express type needs `@types/express`; the one method used is declared instead of adding a dependency.
- Independent verification of T1 and T2: one blocker, IPv6 with a dotted IPv4 tail passed the parser and crashed startup, echoing the value. Reproduced, fixed and rechecked. Final checks: typecheck, architecture, eslint on changed paths, format and integration with the browser probe passed; `corepack pnpm test` 59 passed, 1 skipped.
- Left for the user to decide (not violations of S1-S5): a NUL byte in the email gives 500; hundreds of simultaneous logins from distinct addresses exhaust transactions; `LoginAttempt` rows are never purged; requests from another origin count against the visitor's limit; five wrong passwords lock a known email; `::ffff:0:0/96` is accepted and trusts every IPv4 peer.
- T1 native review (`bd06375`): `granted`; risk and reliability approved with no blocking findings, acknowledged. Left for later: R3-001, the probe helper leaves `APP_PUBLIC_URL` set and skips cleanup if startup throws; R3-002, its rejection message does not identify the case.
- T2 native review (`e1a511f`): `granted`; risk, resilience and reliability approved with no blocking findings, acknowledged. R1-001 and R1-002 are in the list above. Left for later: R4-001, nothing warns at startup when no proxy is listed behind one; R3-001, the parser test reads its source relative to the working directory; R3-002, the maximum prefixes `/32` and `/128` are untested.
- Not published. Next step: the user decides about publishing; the commits together exceed the 400-line budget, and each is under it.
- L2: User: "si" (publish as a tracker plus two chained pull requests).
- Delivery: feature-branch-chain from `feat/login-exposure-tracker`. Slice 1 `feat/login-exposure-logout`: `bd06375` (296 changed lines). Slice 2 `feat/login-exposure`: `e1a511f`, `3607a0b` and this record.
