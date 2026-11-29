# API modules: reorganize `apps/api/src` into the modules of the plan

Branches: `test/route-and-login-checks` (T1), then `refactor/api-modules` (T2, T3) | Delivery: two pull requests, stacked to `main`
Runner: `corepack pnpm test`, `corepack pnpm test:integration --browser` | Before the first inventory slice.

## Specs

- S1: "I-02: Barrido reflexivo de rutas protegidas (ninguna ruta queda sin guardia de autenticación/rol)." The sweep pins every public route, every route that only needs a session and the permission of every other route; a change to any of them fails the test.
- S2: "I-03: Login, Argon2id, emisión de cookies httpOnly y rate limit tras 5 fallos." The HTTP check runs through the real application (`createApp`) with the restricted database user.
- S3: Approved map: `common/` (database connection, organization isolation, email, public URL, HTTP request checks) and `modules/` with `auditoria` (audit records), `identidad` (passwords, login, sessions, permissions and guard) and `organizaciones` (organization creation, members, invitations and their mail). `main.ts`, `app.ts`, `cli/` and `generated/` stay where they are.
- S4: Each module exposes `index.ts` and has only the layers it uses: `dominio`, `aplicacion`, `infraestructura`, `http`.
- S5: One direction only: `organizaciones` → `identidad` → `common`; `auditoria` → `common`. `dependency-cruiser` enforces it: `common` imports no module, modules import each other only through `index.ts`, and `dominio` imports neither Prisma, Nest nor outer layers.
- S6: Moves only. Routes, database and operator commands do not change, and code identifiers and file names stay. Out of scope: separating Prisma from `aplicacion`, and the injectable clock.

## Tasks

- T1 [S1, S2] inline — complete (ec36d6d)
- T2 [S3, S4, S6] inline — in progress
- T3 [S5] inline — pending

## Log

- L1 (2026-11-29): "el plan esta en la carpeta /docs_plan/PLAN_DE_DESARROLLO.md, pero hay que seguir desarrollandolo y darle mas especificidad, y antes hay que revisar que se cumpla con todo lo de la fase 1 (ignorando eso de las semanas), y creo que no es el momento todavia de empezar con la app movil nativa.
  Lo mejor ahora es continuar con tus pasos recomendados, empezando por el primero, cerrar la fase 1"
- L2 (2026-11-29): a read-only audit of the identity block found no module layout, and weak spots in `I-02` (it does not pin permissions or session-only routes) and `I-03` (hand-built module, owner connection). User: "si, reoganizamos".
- L3 (2026-11-29): the map in S3 to S6 and the order (tests first, then the move) were proposed; user: "si, apruebo". Two readings of the plan were stated with it: members and invitations go to `organizaciones`, and the guard goes to `identidad` instead of `common`.
- L4 (2026-11-29, T1, `Risk: none`, tests only):
  - `I-02`: the new expectations failed against the old sweep, then passed. In a throwaway copy, weakening one member route to `read` passed the old sweep and failed the new one.
  - `I-03`: requiring the restricted user failed with the hand-built module ("the API did not use its restricted user") and passed through `createApp`.
  - The forced session failure then stopped being counted: its sequence was usable only by the owner. `fireguard_app` now gets `USAGE` on it.
  - The unit test that fakes the probe was updated, and the probe now also requires `APP_DATABASE_URL` (failed first, then passed).
  - Checks: `test:integration --browser` 31/31; `test` 74 (73 pass, 1 skipped); eslint, prettier, architecture and `tsc` clean.
- L5 (2026-11-29): `ec36d6d` assessed from `a9c6105`: medium, `under_budget`; no native review, the boundary stays at `a9c6105`.
