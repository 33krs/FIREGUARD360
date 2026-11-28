# Accept an invitation without creating a session

Branch: `fix/accept-without-session` from `main` (`a6b3b21`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration --browser`

## Specs

- S1: `POST /api/v1/invitations/accept-existing` with `{token, password}` is public, requires the trusted origin and JSON, and accepts for the account of the invited email (200 `{accepted: true}`). It creates no session and sets no cookie. The email never comes from the request.
- S2: An unusable invitation answers 400 "Invitation failed" before any password check, so nothing counts toward the lockout.
- S3: A wrong password, no account, or an account without a password answer 401 "Invalid credentials" and count toward the same lockout as login (5 failures, 15 minutes, then 429), in both directions. A right password clears the count.
- S4: Someone who is already a member gets 400 and nothing changes.
- S5: At most 5 requests per minute per client address (429).
- S6: On the page, "Ya tengo cuenta" asks only the password, calls this route and never logs in or out. Failures are explained in neutral Spanish, addressing the person as "usted".
- S7: Login and `POST /api/v1/invitations/accept` behave as before.
- S8: No migration and no new dependency.

## Tasks

- T1 [S1-S8] inline — complete — the route and the page; high-risk items 2 and 3; commit `88aa8ad`

## Log

- L1: User: "si, diseñala" (design the fix for the failed logout reported as success), then "si" (implement the design on a new branch, without publishing). The design: accept with token and password in one request, with no session; the smaller alternative (retry and warn on the page) was not chosen.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- Evidence: before the route, the new probe got 404 and the route sweep failed; before the page change, the browser test failed on the email field.
- Verification (independent): S1-S8 met, no blockers. 52 login, `accept-new` and `accept` scenarios behaved as on `a6b3b21`; parallel wrong attempts across both routes stop at 5; races during the password check ended in 400 with no membership; the three 401 cases are not told apart by body or timing; each broken rule in a copy made a test fail. Its two suggested tests (parallel attempts, revocation during the password check) were added.
- Final checks: integration with browser 26/26, unit tests 70 with 1 skipped, typecheck, architecture, eslint on the changed paths and prettier clean.
- Known limits: someone who became a member after being invited still has the password checked before the 400; an account without a password would be sent back and forth between both options (no application path creates one); with no email field a password manager may fill another password, which counts toward the lockout; whoever holds the link can lock that account's login, as anyone knowing the email already can.
- Native review (granted by the user; risk, resilience and reliability lenses; range `a6b3b21..c0f3166`, high, 574 lines): approved and acknowledged, lineage `review-56deef65d49e100c`. No blocking findings, no correction. Three suggestions, left open: re-check membership before the password is verified (a right password gives 400 and a wrong one 401 for someone who became a member after the invitation); say in the code that the re-check inside `acceptInvitation` is the authoritative guard; assert the failure count after a right password that ends in 400.
- L2: User: "si" (2026-11-28: push and open one pull request, accepting that it exceeds about 400 changed lines). That pull request holds `88aa8ad`, `c0f3166`, `3203fbd` and this record.
