# Inventory delivery 1: minimal web for categories, places and assets

Branches, stacked to `main`: `feat/inventory-model` (T1), `feat/inventory-assets` (T2), `feat/web-login` (T3), `feat/web-inventory` (T4) | Delivery: four stacked pull requests
Runner: `corepack pnpm test`, `corepack pnpm test:integration --browser` | Specification: `docs_plan/PLAN_DE_DESARROLLO.md`, inventory sections 1 to 12 (git ignored).

## Specs

- S1 Serving: the web and the API share one origin, because every mutation rejects an `Origin` other than `APP_PUBLIC_URL`. In development Vite forwards `/api` to NestJS and `APP_PUBLIC_URL` is the Vite address. In production Caddy serves the built web and forwards `/api` and `/invitacion` to the API; the Caddy file itself arrives with the pilot deployment.
- S2 Data (one migration per pull request: categories and places in T1, assets in T2):
  - Categories: one of three fixed groups (Material Mayor, Material Menor, EPP y ERA) and a name unique in the organization, ignoring case. Every organization gets the starting list, existing ones included.
  - Places: a tree with no cycles; names unique among siblings.
  - Assets: a code, a name, a category, a place, a state (`OPERATIVO`, `EN_MANTENCION`, `DE_BAJA`) and the optional fields of the record (brand, model, serial number, acquisition date, cost, useful life in months, residual value with 0 by default and not above the cost, expiry date) plus `deletedAt`. The code is letters, numbers and `-` `_` `.` `/`, without spaces, up to 50 characters, and unique ignoring case among non-deleted assets.
  - Row-level security on the new tables; an audit record for each creation and change.
- S3 API:
  - `GET /api/v1/session`: the account and its organizations, with the role in each.
  - Categories, places and assets: create, edit and view, under `/api/v1/organizations/:organizationId/`.
  - Creating and editing an asset accept `OPERATIVO` or `EN_MANTENCION` only; `DE_BAJA` needs a date and a reason and arrives with delivery 3.
  - A basic asset list: the newest 50. Search, filters and cursor pagination belong to delivery 3.
  - Reading needs `read`; every change needs `inventory:manage`, a trusted `Origin` and a JSON body.
- S4 Web: React 19, Vite, Tailwind CSS 4 and shadcn/ui, with React Router and TanStack Query. Screens: login, closing the session, choosing an organization (when there is more than one), asset list, new asset, edit, detail, categories and places. Editing actions are hidden without `inventory:manage`; the API refuses them anyway. Interface text in neutral Spanish with "usted". No service worker yet.
- S5 Tests: unit tests for the rules; `I-04` "Creación de activo con unicidad compuesta (organizacion_id, codigo)."; isolation of the new tables as in `I-01`; the `I-02` route sweep kept current; the first part of `E-01` in Playwright: log in, create an asset and view it.
- S6 Delivery: four stacked pull requests to `main`, each usable alone: (1) model, categories and places; (2) assets and the session route; (3) web base, login and choosing an organization; (4) inventory screens and the browser test.
- S7 User: "recuerda que todo sea lo mas ordenado y profesionalizado posible".
- Out of scope: QR, search and pagination, deletion and de-registration screens, vehicles and people, photos, labels (deliveries 2 to 6).

## Tasks

- T1 [S2, S3 categories and places, S5, S7] delegated (context backstop) — complete (c8b3e2c, 048e324) — model, categories and places; `Risk: items 1, 2`
- T2 [S2 assets, S3, S5, S7] delegated (context backstop) — complete (42c776f, c622915, 18b317b, 2707a5f) — assets and the session route; `Risk: items 1, 2`
- T3 [S1, S4, S7] delegated (context backstop), correction inline — complete (6949a56, 9db8755, 4fedead, 4346d99, 1bffee4, 609ba63) — web base, login, choosing an organization; `Risk: items 2, 4, 5`
- T4 [S4, S5, S7] delegated (context backstop) — complete (ed52730, d0ebbb3, d55da7e, e395bee, cfe98fa, 113e2b6, 59d6f31, 2b28032, 70df3d9) — inventory screens, link to switch organization and the browser test; `Risk: items 2, 5`

## Log

- L1 (2026-11-29): the inventory specification was written into the plan and approved: "si, aprobado, pasemos al diseño de la web mínima".
- L2 (2026-11-29): the design in S1 to S6 was proposed; user: "apruebo el diseño".
- L3 (2026-11-29, T1 route): the parent context is past the long-session backstop, so T1 goes to one bounded writer.
- L4 (2026-11-29, decision): only `createOrganization` creates organizations. Categories live in `inventario`, which will depend on `organizaciones` (places, people), so `organizaciones` must not import `inventario`: `createOrganization` receives the seeding step from its caller, inside the same transaction.
- L5 (2026-11-29, finding): the API compiles to CommonJS and `@fireguard/shared` exports only ESM TypeScript sources, so the API cannot import it as it is. T1 and T2 validate input in the API as the existing code does; how schemas are shared with the web is decided in T3.
- L6 (2026-11-29, decision): S2 is split into one migration per pull request, so each stacked pull request can land alone.
- L7 (2026-11-29, T1): Prisma applies migrations in the text order of their names, so `10_` ran before `9_row_level_security` and a clean deploy failed. The migration is `9a_inventory_categories_places`; the next ones are `9b_`, `9c_`.
- L8 (2026-11-29, T1 verification, `Risk: items 1, 2`):
  - Independent verification: upgrading a database with data left the existing rows unchanged, the restricted user could not cross organizations, 160 concurrent moves left no cycle and the operator command matched the baseline.
  - Blocker: a lone surrogate in a name returned 500 (nothing was saved). Fixed with one name rule in `common/display-name.ts`; the recheck closed it.
  - Also fixed: a role lost while a change waited for the organization lock no longer lets it through, and names that look the same now collide.
  - Not changed: write transactions keep the default time limits (many simultaneous writes answer 500), as member writes do.
- L9 (2026-11-29, assumption awaiting the user): the starting categories get no audit record of their own; they are part of creating the organization, and the migration adds them to existing ones without records. Audit records of categories and places include their names, which someone could fill with personal data.
- L10 (2026-11-29): two commits, database then API. The second is about 3,100 added lines, mostly tests; a finer cut would split shared files, so the pull request will need a size exception. At the first commit alone: unit 79 pass, 1 skipped; integration 31/31. At the second: typecheck, architecture, prettier and eslint clean; unit 120 pass, 1 skipped; integration 32/32.
- L11 (2026-11-29, review): from `858967b` the three commits are high risk (41 files, 3,444 changed lines). The user granted the native review ("1, granted"; risk, resilience and reliability): approved and acknowledged at `2b46009`. Two non-blocking warnings about one point (R3-001, R4-001): category and place writes keep the default transaction time limits while the lists pass longer ones, so a burst of writes in one organization can answer 500 (nothing is partly saved; no test covers it). Left as later work; proposed before the bulk import.
- L12 (2026-11-29, delivery): asked whether to publish `feat/inventory-model` as the first pull request with a size exception and keep both points of L9 as they are, the user answered "si". Names in audit records are to be looked at again when anonymization is designed, with the people register.
- L13 (2026-11-29, delivery): PR #77 merged as `76c07d6`; CI on `main` passed (unit 120 pass, 1 skipped; integration 32/32).
- L14 (2026-11-29, decision): asked whether an asset code is letters, numbers and `-` `_` `.` `/`, without spaces, up to 50 characters, with `BX-04` and `bx-04` as the same code, the user answered "si".
- L15 (2026-11-29, T2, from the plan and the code): the plan requires a date and a reason for `DE_BAJA`, which arrive with delivery 3. An `Asset` table with only code and name exists since the first migration; `9b_inventory_assets` completes it and refuses to run when it holds rows, which the application never allowed creating. Asset writes pass the long transaction limits, so they do not repeat R3-001.
- L16 (2026-11-29, correction): the plan puts closing the session in delivery 1 and S4 omitted it; added to S4 (T3). The route already exists.
- L17 (2026-11-29, T2, assumptions awaiting the user): accented letters and Ñ count as letters in a code; name, brand, model and serial number follow the rule for names (one line, up to 100 characters); amounts are whole pesos up to 999,999,999,999; without a cost the residual value must be 0.
- L18 (2026-11-30, T2, `Risk: items 1, 2, 4`): three commits, database, assets and session route, plus `2707a5f`.
  - Independent verification: no blockers. Upgrading a database with data left its rows unchanged; the refused migration changed nothing and recovered as its message says; the restricted user could not cross organizations; 300 concurrent creations over five codes gave one asset each; categories, places, members, login and logout behaved as before.
  - Its probe for overlapping edits and a README note on the refused migration were added in `2707a5f`.
  - Checks: typecheck, architecture, eslint and prettier clean; unit 153 pass, 1 skipped; integration 35/35.
- L19 (2026-11-30, T2, left as later work): an asset set to `DE_BAJA` outside the application can still be edited, so delivery 3 must refuse that; hundreds of simultaneous requests make the session guard answer 403 and category writes 500, from the default limits.
- L20 (2026-11-30, T2, awaiting the user): the plan says audit records hold identifiers, roles and dates; asset records keep the whole asset before and after, with name, brand, model and serial number.
- L21 (2026-11-30, review): from `76c07d6` the six commits are high risk (31 files, 3,570 changed lines). The user granted the native review ("1"; risk, resilience and reliability): approved and acknowledged at `914f179`. Non-blocking: `GET /api/v1/session` reads each organization in its own transaction, one after another, so it grows with their number and fails as a whole (R4-001, R3-002); an asset set to `DE_BAJA` outside the application can be edited out of it (R3-001, see L19).
- L22 (2026-11-30, delivery): asked whether to publish `feat/inventory-assets` with a size exception, keeping the asset audit records (L20) and the rules of L17 as they are, the user answered "si, hazlo". The plan's sentence on what audit records hold now says so.
- L23 (2026-11-30): "PR 78 mergeado". Merged as `fb404a7`; `feat/web-login` created from it. CI on `main` passed.
- L24 (2026-11-30, T3, finding before writing): the API loads login only with an `https:` `APP_PUBLIC_URL` (`common/public-url.ts`), and S1 makes that the Vite address in development, so Vite must serve HTTPS there. The rule of the API stays as it is. T3 needs downloads from `registry.npmjs.org` and `ui.shadcn.com`; asked for authorization before them.
- L25 (2026-11-30, authorization): asked to allow anonymous downloads without install scripts from `registry.npmjs.org` (React 19, Vite, Tailwind CSS 4, React Router, TanStack Query, shadcn with its helpers, the Vite local certificate plugin) and from `ui.shadcn.com` (button, input, label and card through the shadcn CLI), the user answered "Sí, ambas (Recomendado)". The registry shows no install scripts on the direct packages; `cn` is published by shadcn with provenance.
- L26 (2026-11-30, T3 route and assumptions): one bounded writer (context backstop). The web declares the types of the responses it reads, and the API and `packages/shared` stay unchanged (settles L5 for now); web paths are in Spanish like `/invitacion`; one organization opens directly and none shows a message; the development proxy forwards `/api` and `/invitacion`; `lucide-react` is pinned to a release older than a week.
- L27 (2026-11-30, T3, writer done, `Risk: items 2, 4, 5`): `apps/web` with login, closing the session, organization choice and a minimal organization home; about 1,700 authored changed lines plus lockfile and generated components. Reported: all checks clean, unit 165 pass, 1 skipped; integration 36/36; the parent repeated the unit tests with the same result. `lucide-react`, `tw-animate-css` and `radix-ui` were not needed. Independent verification pending. Noted: a 403 from `GET /api/v1/session` reads as signed out, so a failed session lookup looks like an ended session; the organization home has no link to switch organization (for T4).
- L28 (2026-11-30, T3 verification):
  - Independent verification confirmed the writer's numbers and found one blocker, B1: when the session lookup failed, the guard answered 403, so "Cerrar sesión" was reported done while the cookie and the session stayed.
  - Correction, inline: the guard answers 503 when it cannot check a session; 403 now means there is no valid one. This changes L26 ("the API stays unchanged"). README says so; the verifier's probes for B1, offline behaviour and the 20 s limit were added.
  - Checks after it: typecheck, architecture, eslint and prettier clean; unit 166 pass, 1 skipped; integration 36/36. Recheck of B1 pending.
  - Not blockers, left open: other tabs of the same browser are not told when the session changes (N1); the Vite development server also serves other files of the repository, `docs_plan/` included, to pages on localhost (N4); the login email and password stay in memory for some minutes (N10); a failed membership lookup still answers 403; no link to switch organization (T4).
- L29 (2026-11-30, T3 close):
  - Recheck: B1 closed with its original reproduction; the correction showed no defect of its own, and 403 and 503 stay apart under load.
  - It found the browser probe failing about once in nine runs, from a race in the probe itself; fixed, and the integration suite passed twice more, 36/36.
  - Four commits: the guard fix, the session logic, the screens and the browser probe. Each one alone passes typecheck, lint, architecture and the unit tests (153, 165, 166, 166).
- L30 (2026-11-30, review): from `fb404a7` the five commits are high risk (40 files, 3,222 changed lines). The user granted the native review ("granted"; risk, resilience, readability and reliability): approved and acknowledged at `c8e9832`. Non-blocking:
  - the Vite development server does not restrict which files of the repository it serves (R1-001, see N4);
  - the API's own 503 is shown as a connection problem of the user's (R2-001);
  - a lost answer to logout reads as not closed until the session is read again (R4-001);
  - untested: a network failure on that second read (R3-001) and an email with spaces around it (R3-003); the session read does not pass the abort signal on (R3-002).
- L31 (2026-11-30, delivery): asked whether to correct two findings and then publish `feat/web-login` with a size exception, the user answered "Corregir y publicar (Recomendado)".
  - `1bffee4`: the development server serves only `apps/web` and the installed packages (N4, R1-001). `609ba63`: the API's own 503 reads as a server problem, not as the person's connection (R2-001). `Risk: none`; each is pinned by a test.
  - Checks: typecheck, architecture, eslint, prettier, web build and audit clean; unit 167 pass, 1 skipped; integration 36/36. Assessed from `c8e9832`: medium, under the budget, no review.
- L32 (2026-11-30): "mergeado". PR #79 merged as `d8685cd`; `feat/web-inventory` created from it. CI on `main` passed. T4 also takes the link to switch organization (L27); a 403 from an inventory route is not read as signed out (L29), and the login credentials should not stay in memory (N10, L28).
- L33 (2026-11-30, authorization): asked to allow the shadcn table, select and badge components from `ui.shadcn.com`, and from `registry.npmjs.org` the CLI and the helpers they need, anonymously and without install scripts, the user answered "Sí, autorizo (Recomendado)".
- L34 (2026-11-30, T4 route and assumptions): one bounded writer. Inside an organization the asset list is the home; web paths in Spanish; editing actions only for `Administrador` and `EncargadoMaterial`; the list says when it shows only the newest 50; an asset in `DE_BAJA` offers no editing; money is formatted with `formatClp` from `packages/shared`; the API stays unchanged.
- L35 (2026-11-30, T4, writer done, `Risk: items 2, 4, 5`): asset list, new, edit and detail, categories, places and the link to switch organization; about 4,270 authored changed lines plus lockfile and generated components; `lucide-react` 1.78.0 added. Reported: all checks clean, unit 191 pass, 1 skipped; integration 37/37 in 209 s of a 300 s limit; the parent repeated the unit tests with the same result. Independent verification pending. Writer's assumptions: category and place "view" is the list; the newest-50 note appears whenever 50 come back; a blank residual value means 0; no detection of concurrent edits, the last save wins; a role lost with a form open keeps what was typed and disables saving. Nine commits proposed, each one passing on its own.
- L36 (2026-11-30, T4 verification, cut once by the usage limit and resumed):
  - No blockers; S1 to S7 hold. Its probe for four changes no test caught (double submit, what an edit is measured against, a fresh read before editing, typed text between organizations) was added to the inventory browser probe.
  - Nine commits, each alone passing typecheck, lint, architecture and the unit tests (169 to 191, 1 skipped); on the last one integration 37/37 in 209 s. A permission rule denied one copy command of the verifier inside its scratch copy; it repeated it with literal paths.
  - Left open, most important first: a form filled in one tab saves as whoever signed in meanwhile in another tab (N1, which now writes); a place tree deeper than about 15 levels scrolls sideways on a phone; a failed save says nothing once the person has left the form; no detection of concurrent edits; the saved notice reappears on reload or back; the development server still serves files of `packages/shared` and, through the package links, API sources; `0.500` is read as 500; focus after cancel or retry and one title for every screen; the integration run takes about 210 s of its 300 s limit.
