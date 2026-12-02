# Inventory delivery 3: list, baja and deletion

Branches, stacked to `main`: `feat/inventory-list-api` (T1), `feat/inventory-list-web` (T2), `feat/inventory-list-baja` (T3) | Delivery: three pull requests, each as small as its unit allows
Runner: `corepack pnpm test`, `corepack pnpm test:integration --browser` | Specification: `docs_plan/PLAN_DE_DESARROLLO.md`, section "10. Orden de entrega", row 3, and sections 4 and 9 (git ignored).

## Specs

- S1 Plan. "Listado | Búsqueda, filtros y paginación por cursor; baja y eliminación | `I-14`, `I-15`". "Cada entrega es una Pull Request que deja algo utilizable en el navegador."
- S2 Search. Design: one field that matches code, name and serial number, ignoring case and accents ("piton" finds "Pitón"). Built with a stored search key instead of the `unaccent` extension (L4).
- S3 Filters. Design: category, place and state. A place includes the places inside it. Assets `DE_BAJA` are not listed unless the state filter asks for them.
- S4 Cursor. Plan I-14: "Paginación determinista basada en cursor sobre dataset de 250+ registros." Design: 50 per page, opaque cursor, stable order when two assets share a creation instant, "Cargar más" in the web, search and filters kept in the address.
- S5 Baja. Plan: "Estados: `OPERATIVO`, `EN_MANTENCION` y `DE_BAJA`." Baja: "La pieza existió y se retira"; "Se conserva en el historial y los reportes"; requirement "Fecha y motivo"; "Sigue ocupado" (the code). Design: `inventory:manage`; the date is not in the future nor before the acquisition; the reason is required, up to 500 characters; irreversible; audited; a `DE_BAJA` asset is not edited and gets no new QR; its page shows date and reason.
- S6 Deletion. Plan: "Se registró por error"; "Deja de aparecer en listados y reportes"; "Sin movimientos ni mantenciones, y sin activos en su interior"; "Puede volver a usarse" (the code). "La eliminación es lógica (`eliminado_en`). La unicidad del código se aplica solo entre los activos no eliminados de la organización (`I-04`, `I-15`)." Design: `inventory:manage`, confirmation, audited; no movements, maintenance or contents exist yet, so each later delivery adds its own condition; a deleted asset is gone from the list, the page and the QR.
- S7 Tests. "I-14: Paginación determinista basada en cursor sobre dataset de 250+ registros." "I-15: Filtrado de activos bajo borrado lógico (eliminado_en IS NULL)."
- S8 Same standard as before: user's words, "recuerda que todo sea lo mas ordenado y profesionalizado posible".
- Out of scope: carts and people (delivery 4), photos (5), PDF labels (6), the open question about the contents of a cart given a baja.

## Tasks

- T1 [S2, S3, S4, S5, S6, S7, S8] API, `Risk: items 1, 3`, inline, two work units:
  - A [S2, S3, S4, S7] list: `searchKey` column and migration `9d_asset_search_key`, search, filters, cursor, probe I-14 and I-15, README. Done and verified (unit 237, integration probes "Asset list", "Assets", "QR codes" and the `9d` migration test); commit: this one.
  - B [S5, S6, S7] baja and deletion: migration `9e_asset_decommission` (day and reason columns, checks, a trigger that freezes a DE_BAJA row), `POST assets/:id/decommission`, `DELETE assets/:id`, audit `asset.decommissioned` and `asset.deleted`, README. Done and verified (unit 250, full integration 45 of 45 with the browser probes, web build); commit: the one that follows A. Independent verifier and native review pending (L3).
- T2 [S2, S3, S4, S8] web: search, filters, "Cargar más", address state
- T3 [S5, S6, S8] web: baja and deletion dialogs, baja shown on the page, browser test

## Log

- L1 (2026-12-02): "si, continua con el diseño"
- L2 (2026-12-02): design proposed in chat (the specs above, three pull requests, about 2,000 authored changed lines); the user answered "apruebo". Branch `feat/inventory-list-api` starts from `main` at `86c9d39`.
- L3 (2026-12-02): decision: first the API; the migration is high risk (item 1: persisted format), so it gets an independent verifier and the native review.
- L4 (2026-12-02): deviation from the approved design, S2 only: the search reads a stored `searchKey` (code, name and serial number, lower case and without accents) that the application writes with every change and that migration `9d_asset_search_key` fills for the assets that exist, instead of the `unaccent` extension, because Prisma's typed `contains` cannot call a database function and the list must stay inside the typed, organization-scoped delegates. The behavior the user approved is the same: "piton" finds "Pitón", `ñ` is found as `n`, every word must be found. Known limit: the backfill folds the usual Spanish letters; any other accented letter in an existing asset is folded the next time it is saved.
- L5 (2026-12-02): found by the I-14 probe, not by the unit tests: Prisma's `contains` does not escape `%` and `_`, so a search for "100%" matched everything. `escapeLike` in `asset-list.ts` escapes `\`, `%` and `_`; the unit test and the probe pin it.
- L6 (2026-12-02): unit B decisions, all within the approved design: the baja takes `decommissionedOn` and `decommissionReason` (the names the asset answers with); the day is compared with the server's UTC day; the baja fields appear in a response only for a DE_BAJA asset, after the other fields. The plan says a baja "se conserva en el historial y los reportes" and a deletion is for "Se registró por error", so a DE_BAJA asset is not deleted (409): an assumption to confirm with the user. Deletion has one seam, `deleteAsset`, where later deliveries add their conditions (movements, maintenance, contents).
- L7 (2026-12-02): unit B proof. RED first for the domain rules, the use cases and the controller; the probe `asset-decommission-probe.cjs` passes against the database and fails when the trigger is removed (the finality checks) and when `lockOrganization` is removed from the baja and the deletion (two deletions at once answered 200 and 200). The `9e` migration test (existing rows kept, a hand-written DE_BAJA tolerated and then frozen, column grants) was written with the migration, so it has no observed RED.
