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

- T1 [S1] inline — complete — logout; high-risk item 2
- T2 [S2-S4] inline — pending — limit, trusted proxies and public login; high-risk item 2

## Log

- L1: User: "diseñar el plan?" (design before code); "todavia no lo se" (what will sit in front of the application); "si" (implement the proposed design on a new branch, without publishing).
- Order changed from the proposed one (limit, logout, open): logout first, then the limit together with opening, so no commit has an open login without its limit.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- T1 evidence: the probe against the real application failed first (404), then passed; typecheck, architecture, eslint on changed paths, format and integration passed; `corepack pnpm test` 57 passed, 1 skipped. The guard and logout now read the cookie with the same function.
