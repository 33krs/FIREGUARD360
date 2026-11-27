# Invitation acceptance

Branch: `feat/invitation-new-account` (T1 delivered from `feat/invitation-acceptance`) | Delivery: ask-on-risk, feature-branch-chain | Runner: pnpm

## Specs

- S1: "primero para cuentas existentes autenticadas y después para cuentas nuevas"; existing accounts must authenticate before accepting an invitation.
- S2: "rechazar la invitación sin cambiar su rol ni consumir el token" when the account already belongs to the organization; user: "confirmo".
- S3: "invitaciones de un solo uso emitidas por un administrador"; "venza a las **24 horas**".
- S4: "de momento solo la contraseña" — a new account is created with a password only; the email always comes from the invitation, never from the client.
- S5: "dejemos minimo 8" — invited-account passwords are 8 to 128 characters (maximum approved with the design). Assumption: the administrator bootstrap keeps 10. This replaces the plan's "mínimo 10 caracteres" for invited accounts only.
- S6: Account, membership and invitation consumption are atomic; the invitation is revalidated under lock.
- S7: An existing account, with or without a password, gets a neutral rejection and its credentials are never changed; a concurrent duplicate is also a neutral rejection, never a 500.
- S8: `POST /api/v1/invitations/accept-new` with `{ token, password }`; trusted origin and JSON; 5 attempts per minute per IP with `@nestjs/throttler` in memory; password hashing only after the token is validated; no automatic session.
- S9: The controller stays unregistered. Assumption, following the login convention: the new route has no public marker until exposure is authorized.

## Tasks

- T1 [S1, S2, S3] inline — complete (1465dc9, b9258d7) — transactional acceptance for existing authenticated accounts; risk 2, 4; forecast under 400 lines.
- T2 [S1, S4-S9] inline — complete (837e2ad, 897e010) — acceptance for new accounts; risk 2, 4; forecast under 400 lines; independent verification and native review required.

## Log

- L1: "continua con el siguiente paso recomendado"
- User: "confirmo" — existing membership must be preserved and invitation not consumed.
- Base: origin/main `87a36e54`; production login and mail delivery remain closed.
- T1 implementation: Internal service locks the invitation, checks database clock after lock and matches the authenticated caller account email, then creates membership and marks consumed in one transaction. Existing membership is rejected without role or token changes. No HTTP endpoint is exposed. Focused test RED/GREEN; PostgreSQL integration passed including eight competing accepts, expired token and forced update rollback. Independent verifier rechecked expiry and rollback probes. T1 remains in progress pending native review and session-bound integration.
- User: "quiero omitir solo la revision para este cambio" — native review omitted only for commit `1465dc9`; RDD remains enabled for later candidates.
- T1 session adapter: Added an unregistered authenticated controller, checked trusted origin and content type, and bound account identity to the guard-provided session symbol rather than the request body. Expected invitation rejections map to neutral HTTP 400; unexpected errors propagate. Isolated HTTP/PostgreSQL integration verified no session and foreign origin deny, valid session accepts, replay fails, and the stored role matches. Focused tests, typecheck, format, targeted lint, 51 ordinary tests (one integration skipped), and isolated integration passed. Independent review and targeted recheck passed. Production registration and public login remain disabled; native assessment for the new change remains pending.
- T1 native review (2026-11-27): Gentle AI 5.1.0 publishes the untracked-selection schema, which unblocked the committed-only preflight. Commit `b9258d7` was assessed medium natively and escalated to high (item 2); user answered `granted`; risk, resilience and reliability lenses approved it with no blocking findings, and the acknowledgement burned review authority. T1 is complete; the controller remains unregistered. Engram mirror pending.
- T1 advisory follow-ups (non-blocking): R3-001 the 415 and 400 rejection branches are untested; R3-002/R4-001 concurrent distinct invitations for one account and organization could return 500 (issuance already rejects a second active invitation); R3-003/R4-002 the HTTP probe does not restore `APP_PUBLIC_URL`; R3-004 the replay check asserts only the status.
- User: "si, haz todo eso" — follow-ups R3-001, R3-003/R4-002 and R3-004 addressed in the commit that adds this entry: 415 and 400 branch tests, `APP_PUBLIC_URL` restored, and replay message plus unchanged invitation and membership asserted. The tests cover existing behavior, so no natural RED existed; each new test failed when its controller check was temporarily removed. Suite 53 passed, 1 skipped; typecheck, targeted lint, format and isolated PostgreSQL integration passed. R3-002/R4-001 remains open.
- Assessment of `56e6984`: medium, `under_budget`; no review due.
- User: "si, haz el push y abre el PR"; chain strategy chosen: "Feature branch chain" (569 changed lines, over the 400 budget). Draft tracker `feat/invitation-tracker` from `main` (do not merge until the chain is complete); slice 1 `feat/invitation-service` holds `1465dc9`; slice 2 `feat/invitation-acceptance` holds `b9258d7`, `56e6984` and this entry. The Phase 1 tracker `feat/identity-foundations` was not reused because it lacks changes already on `main`.
- T2 start (2026-11-27): design approved with "si, pero que la contraseña parta de un minimo de 6 caracteres"; after the security tradeoff was explained the user chose "bien, dejemos minimo 8". Earlier: "bien, de momento solo la contraseña". Base: `main` at `08d8511`. Engram mirror pending.
- T2 implementation: slice A `837e2ad` (service, password minimum, service probes) passed alone with 53 tests, 1 skipped, and PostgreSQL integration. Slice B holds the unregistered rate-limited route and this document. RED observed first. Independent verifier: no blockers, S1 and S4-S9 pass, no regression. Its proposed test (no hashing for unusable tokens) was added and fails without the safeguard; the plain-create mutant also fails the concurrency probe.
- T2 known limits: invited accounts with 8-character passwords can hold `Administrador` (by invitation, or by reuse in the bootstrap command), which fits S5 as written; 403 and 415 requests count against the per-IP budget; exposure still needs proxy trust, `ThrottlerModule` with a throttler named `default`, and a public marker.
- Slice A native review (`837e2ad`): `granted`; risk, resilience and reliability approved with no blocking findings, acknowledged and burned. Advisory follow-ups: R1-001 parallel requests with one valid token can each pay for a hash; R3-001 the 8-or-10 minimum is enforced by types only; R4-001 a retry after a lost response is rejected although the account exists.
- Slice B native review (`897e010`): `granted`; risk, resilience and reliability approved with no blocking findings, acknowledged and burned. Advisory R3-001: the HTTP replay of a new account checks only the status. T2 is complete; the controller remains unregistered. Engram mirror pending.
- User: "si, hazlo" — R3-001 addressed: the HTTP replay of a new account also asserts the neutral message and a single account (fails when the message changes). Delivery by feature-branch-chain, as cached: draft tracker `feat/invitation-new-account-tracker` from `main` (do not merge until the chain is complete); slice 1 `feat/invitation-new-account-service` holds `837e2ad`; slice 2 `feat/invitation-new-account` holds `897e010` and the commit adding this entry.
