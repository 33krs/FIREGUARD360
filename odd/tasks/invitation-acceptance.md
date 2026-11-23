# Invitation acceptance

Branch: `feat/invitation-acceptance` | Delivery: ask-on-risk | Runner: pnpm

## Specs

- S1: "primero para cuentas existentes autenticadas y después para cuentas nuevas"; existing accounts must authenticate before accepting an invitation.
- S2: "rechazar la invitación sin cambiar su rol ni consumir el token" when the account already belongs to the organization; user: "confirmo".
- S3: "invitaciones de un solo uso emitidas por un administrador"; "venza a las **24 horas**".

## Tasks

- T1 [S1, S2, S3] inline — in progress — transactional acceptance for existing authenticated accounts; risk 2, 4; forecast under 400 lines.
- T2 [S1] inline — pending — acceptance for new accounts; requires separate security design and verification.

## Log

- L1: "continua con el siguiente paso recomendado"
- User: "confirmo" — existing membership must be preserved and invitation not consumed.
- Base: origin/main `87a36e54`; production login and mail delivery remain closed.
- T1 implementation: Internal service locks the invitation, checks database clock after lock and matches the authenticated caller account email, then creates membership and marks consumed in one transaction. Existing membership is rejected without role or token changes. No HTTP endpoint is exposed. Focused test RED/GREEN; PostgreSQL integration passed including eight competing accepts, expired token and forced update rollback. Independent verifier rechecked expiry and rollback probes. T1 remains in progress pending native review and session-bound integration.
- User: "quiero omitir solo la revision para este cambio" — native review omitted only for commit `1465dc9`; RDD remains enabled for later candidates.
- T1 session adapter: Added an unregistered authenticated controller, checked trusted origin and content type, and bound account identity to the guard-provided session symbol rather than the request body. Expected invitation rejections map to neutral HTTP 400; unexpected errors propagate. Isolated HTTP/PostgreSQL integration verified no session and foreign origin deny, valid session accepts, replay fails, and the stored role matches. Focused tests, typecheck, format, targeted lint, 51 ordinary tests (one integration skipped), and isolated integration passed. Independent review and targeted recheck passed. Production registration and public login remain disabled; native assessment for the new change remains pending.
