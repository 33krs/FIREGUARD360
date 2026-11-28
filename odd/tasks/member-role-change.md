# Change a member's role

Branch: `feat/member-role-change` from `main` (`9d59704`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`

## Specs

- S1: `PATCH /api/v1/organizations/:organizationId/members/:memberId` with `{"role": "..."}` as JSON, from the application origin, for members with `users:manage` (administrators).
- S2: The role is one of the four predefined ones; anything else answers 400 and writes nothing.
- S3: Nobody can change their own role (409, "You cannot change your own role"), so an organization is never left without an administrator, also when two administrators act on each other at once.
- S4: An administrator may change another administrator's role.
- S5: When a member stops being `Administrador`, their pending invitations are revoked in the same transaction, as removing them does: those they issued and those addressed to their email. Each revocation is recorded.
- S6: The new role applies from the member's next request. Sessions are not closed.
- S7: The audit records who changed it, the previous role and the new one. Asking for the role the member already has answers 200 and writes nothing.
- S8: 403 without permission, 404 for a member that is not in the organization. A failure writes nothing.
- S9: Removing members, invitations and the other member routes behave as before. No migration and no new dependency. No email is sent to the member.

## Tasks

- T1 [S1-S9] inline — complete — the route and its transaction; high-risk items 2 and 4; commit `29713e3`

## Log

- L1: User: "si, diseñalo" (design changing member roles), then "si" (implement the design on a new branch, without publishing).
- Engram mirror pending: memory writes are blocked by the auto mode check.
- Evidence: before the implementation the probe got 404 where the route should refuse with 403. One later failure was the test's own delay pushing a demotion past Prisma's 5 s limit.
- Verification (independent): S1-S9 met, no blockers. Over hundreds of concurrent demotions and removals no organization was left without an administrator and no deadlock appeared; member removal, member list and invitation role validation behaved as on `9d59704`. Its suggested tests were added.
- Final checks: integration 26/26; unit tests 73 pass and 1 skipped; typecheck, architecture, eslint on the changed paths and prettier clean.
- Known limits: extra body fields are ignored, as elsewhere; a just-demoted administrator's revocation of an invitation that already passed the guard still completes (as with removal on `9d59704`); an invitation accepted before the demotion commits stays accepted; a demotion of someone with tens of thousands of pending invitations would exceed the 5 s transaction limit and change nothing, while the daily limit of 50 keeps that out of reach.
- Review (native, consent granted, lineage `review-9342c6db6a6339a9`; risk, resilience, reliability, from `9d59704` to `870c4b0`): approved and acknowledged with no findings.
- L2: User: "si" (2026-11-28: push and open one pull request, accepting its size of about 660 changed lines). That pull request holds `29713e3` to this record.
