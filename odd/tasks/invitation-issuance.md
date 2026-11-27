# Invitation issuance: an administrator queues an invitation over HTTP

Branch: `feat/invitation-issuance` from `main` (`7d094ec`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`

## Specs

- S1: `POST /api/v1/organizations/:organizationId/invitations` with `email` and `role`. It needs a session and the `users:manage` permission; non-members get 404.
- S2: The organization is the one the guard verified and the inviter is the session account; neither comes from the body. It needs the trusted origin and JSON, as login does.
- S3: 202 when queued, without the token. 400 for an invalid email or role, with the same email rule the mail sender uses. 409 when an invitation is already pending, and when the person is already a member.
- S4: All four roles can be invited, `Administrador` included.
- S5: Without a valid `INVITATION_OUTBOX_ENCRYPTION_KEY` the route is disabled with a warning; login keeps working.
- S6: Out of scope: sending the email, accepting, listing or revoking invitations. Nobody receives a queued invitation until delivery exists.
- Assumption: emails longer than 254 characters are invalid.

## Tasks

- T1 [S1-S5] inline — complete — route, conflicts and module; high-risk item 2

## Log

- L1: User: "si" (design issuing invitations), then "si" (implement the proposed design on a new branch, without publishing).
- Correction to an earlier statement: the pending limits of the organization-scoped client do not block this route, because issuance runs its own transaction filtered by organization.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- T1 evidence: the probe against the real application failed first (404), then passed; typecheck, architecture, eslint on changed paths, format and integration with the browser probe passed; `corepack pnpm test` 59 passed, 1 skipped.
- Independent verification: no blockers; S1-S5 and previous behavior met. Its extra cases (all roles, 254 characters, form body, permission from another organization) were added to the probe.
- Left for the user to decide: no limit on how many invitations an administrator queues; a mistaken invitation blocks that email for 24 hours; a few hundred simultaneous requests give 500; the sender rule accepts undeliverable addresses such as `a@b`.
- Native review of `0ac36b4` (high, item 2; risk, resilience and reliability lenses; granted by the user): approved and acknowledged. Non-blocking follow-ups: no throttle on the route (risk, resilience); contention failures answer a plain 500, with no retry hint and no test (resilience, reliability); the unit check for a missing key only sets an invalid value, and the absent key is covered by the integration probe alone (reliability).
- L2: User: "si, hazlo" (2026-11-27: push and open one pull request, accepting that it exceeds about 400 changed lines). That pull request holds `0ac36b4`, `0d4b8e1` and this record.
