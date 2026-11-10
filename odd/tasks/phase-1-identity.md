# Phase 1 identity foundations

Tracker: `feat/identity-foundations` | First child: `feat/identity-access-guard` | Delivery: `feature-branch-chain` | Runner: pnpm | Forecast: over 400 authored lines

## Specs

- S1: "Guardia global de permisos que exige decorador explícito por endpoint (`I-02`, `U-07`)."
- S2: "4 roles predefinidos: `Administrador`, `EncargadoMaterial`, `Operador`, `Consulta`." Confirmed baseline: Consulta reads; Operador records movements and inspections; EncargadoMaterial manages inventory and maintenance; Administrador also manages users and organization.
- S3: "Gestión de sesiones autenticadas mediante cookies seguras (`httpOnly`, `Secure`, `SameSite=Lax`)."
- S4: "Hashing de credenciales con **Argon2id** (mínimo 10 caracteres) y mitigación de fuerza bruta con `@nestjs/throttler` (bloqueo 429 tras 5 fallos consecutivos)." "Mensajes de respuesta neutros para prevenir enumeración de usuarios."
- S5: "Filtro automático de aislamiento multi-inquilino mediante extensión de Prisma (`I-01`)."
- S6: "Registro inmutable de eventos de auditoría (`antes` y `después` en formato JSON)."
- S7: "alta controlada o por invitación", "sin registro público"; user: "confirmo el modelo". Exact provisioning mechanism remains to be designed.
- S8: User: "con correo electronico" as the login identifier.
- S9: User: "si, esta la posibilidad de pertenecer a varias organizaciones" for one person with one email.
- S10: "quitar espacios al inicio y al final, convertir la dirección completa a minúsculas y **no** alterar puntos ni alias `+`"; user: "confirmo la regla".

## Tasks

- T1 [S1, S2] inline — in progress — public route marker and fail-closed guard; authenticated permission enforcement remains pending; high-risk item 2
- T2 [S3, S4, S7] inline — pending — authenticated sessions and controlled provisioning; high-risk item 2
- T2a [S4] inline — in progress — Argon2id password hashing and verification; high-risk items 2 and 5
- T2b [S2, S7, S8, S9] inline — in progress — backward-compatible account and organization membership model; high-risk items 1 and 2
- T2c [S8, S10] inline — complete — email normalization helper in commit `b2362bf`; high-risk item 2; no account creation or login
- T3 [S5] inline — pending — tenant isolation; high-risk items 1 and 2
- T4 [S6] inline — pending — immutable audit records; high-risk items 1 and 2

## Log

- L1: "vamos con el siguiente paso"
- User: "confirmo el modelo. Ademas, vuelve a intentar la sincronización de CodeGraph"
- User: "Confirmo" (the proposed role responsibilities).
- User: "2" (feature-branch-chain: a draft no-merge tracker PR and child PRs targeting the preceding branch).
- User: "con correo electronico"; "si, esta la posibilidad de pertenecer a varias organizaciones".
- CodeGraph sync succeeded with Node 26.8.2; index reports up to date with an older-engine warning.
- Fetched `origin/main` with user authorization at `edaa47b` and branched for Phase 1. Initial API exposes only health; authentication, roles and tenant filtering do not yet exist. No writer trigger is established; work is inline with independent high-risk verification.
- T1 initial slice: Added the confirmed role responsibility constants, explicit public-route metadata, and a global guard that denies every non-public route until authenticated sessions exist. This is not yet role enforcement or tenant isolation. The access test failed first because `access.js` did not exist, then passed; the health test and ordinary suite passed (15 passed, I-13 skipped), as did typecheck, lint, formatting and architecture. Independent security verification is pending. The first direct `pnpm` invocation failed because `pnpm` was not on PATH; cached Corepack was used offline.
- T1 security recheck: Independent verification found that class-level public metadata authorized an undecorated method. A real-Reflector regression reproduced the issue; restricting the marker to each handler fixed it. Targeted independent recheck passed (403 unmarked, 200 explicitly public). The full ordinary suite passed after the fix (15 passed, I-13 intentionally skipped); typecheck, lint, formatting and architecture passed. Native review and a delivery-chain decision are pending. No commit has been made.
- T1 delivery: The user chose `feature-branch-chain`. Tracker commit `f1132a1` was assessed passive. Guard commit `a0ddae3` passed the approved native risk and reliability review without findings; acknowledgement consumed its authority. Both tracker and child branches were pushed. PR creation remains a separate user decision; authenticated role enforcement and tenant isolation remain pending.
- T1 PRs: User authorized both PRs. Draft tracker PR #6 targets `main` and must not be merged until the entire feature is ready; child PR #7 targets `feat/identity-foundations` and contains guard commit `a0ddae3` and its review record. PR-triggered CI runs were in progress at creation. Neither PR was merged.
- T2a start: PR #7 merged into the tracker at `25324d2` with both CI checks successful. The user authorized fetching `origin/feat/identity-foundations`; branch `feat/identity-password` starts from that merge. Implement password hashing without adding login endpoints or trusting unauthenticated identities.
- T2a implementation: Added `@node-rs/argon2` 2.2.2 with explicit Argon2id v19, 19 MiB, two passes, one lane, 16-byte random salts and 32-byte output; ten Unicode code points are required for new passwords. Verification accepts only canonical PHC encodings with these exact bounded parameters; any future policy change needs an explicit migration strategy. Initial tests failed because the helper was absent, then passed. Independent verification found malformed noncanonical Base64 could throw; a regression reproduced it, and canonical validation plus a focused independent recheck resolved it. Full suite: 16 passed, I-13 intentionally skipped; typecheck, lint, format and architecture passed; frozen offline install passed; anonymous npm audit found no known vulnerabilities. Native review remains pending. No authentication endpoint or session exists yet.
- T2a delivery: Commit `ef5d91b` passed the approved native risk, resilience and reliability review without findings; acknowledgement consumed its authority. Branch `feat/identity-password` was pushed. A child PR against `feat/identity-foundations` requires separate user authorization; this slice does not implement login or sessions.
- T2a PR: User authorized PR #8 from `feat/identity-password` to `feat/identity-foundations`. The initial branch CI run passed; the PR-triggered run was in progress. PR #6 remains the draft no-merge tracker; neither PR was merged as part of this action.
- T2b start: PR #8 merged into the tracker at `736af15` with CI successful. `feat/identity-memberships` starts at that merge. Existing organization-scoped User rows must remain usable; login and tenant selection remain unavailable until their own secure implementation.
- T2b implementation: Added a global Account with a unique `emailCanonical`, linked existing organization-scoped User rows to it through nullable `accountId`, and added one role per membership with least-privilege `Consulta` default. The unique `(organizationId, accountId)` pair permits one account in multiple organizations but not twice in one. Existing unlinked User rows are preserved. The database does not enforce email canonicalization; enforce and verify that policy before enabling account creation or login. Initial identity migration test failed because the new migration did not exist, then passed. A disposable PostgreSQL test passed both clean migration and seeded legacy upgrade, including duplicate memberships, foreign keys, email uniqueness and independent roles. Full suite: 17 passed, I-13 skipped in the ordinary suite and passed separately; typecheck, lint, format, architecture and Prisma generation passed. Independent verification and native review are pending. No sessions, login or tenant isolation are implemented.
- T2b independent verification: Clean install, seeded legacy upgrade, baseline comparison and data-hash checks after rejected SQL passed. The baseline schema fixture matched the original schema byte-for-byte; the parent repeated the migration test successfully. Existing account email uniqueness is exact-string only, not canonicalization enforcement. Native review remains pending.
- T2b delivery: Commit `3928049` passed the approved native risk, resilience and reliability review without findings; acknowledgement consumed its authority. Branch `feat/identity-memberships` was pushed. A child PR against `feat/identity-foundations` requires separate user authorization.
- T2b PR: User authorized PR #9 from `feat/identity-memberships` to `feat/identity-foundations`; created as child of draft tracker #6. PR #8 was merged at `736af15` with both CI checks successful. PR #9's CI is pending its first run. Tracker #6 remains draft and must not be merged until Phase 1 is complete.

- T2b merge: PR #9 merged into the tracker at `b2faf2a` with both CI checks successful. Tracker PR #6 remains draft.
- User: "confirmo la regla" (email normalization rule in S10). Branch `feat/identity-email-normalization` starts from `b2faf2a`; implement the helper and tests without enabling account creation or login. Database enforcement and wiring into all identity write/read paths remain prerequisites for enabling authentication.
- T2c implementation: Added a pure `normalizeEmail` helper using JavaScript `trim()` and `toLowerCase()` without provider-specific dot or plus-alias changes. The first focused test failed because the helper did not exist, then passed. Ordinary suite: 18 passed, I-13 skipped; typecheck, lint, format and architecture checks passed. Independent security verification and the parent spot check passed, including Unicode whitespace/casing and alias distinctions. The helper is not yet called by account creation or login, and the database still enforces only exact-string uniqueness; both wiring and consistent enforcement remain mandatory before those features are enabled. Native review is pending.
- T2c review: Commit `b2362bf` passed the approved native risk and reliability review without findings; the exact acknowledgement consumed its authority. This helper is not yet connected to identity flows and does not enforce canonicalization at the database boundary.
