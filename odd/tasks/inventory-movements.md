# Inventory movements

Objective: assignments, returns and transfers of assets, with their history (weeks 8-9 of the plan, before the Excel import).
Branches: `feat/movements-api` (T1) from `main` (`d114f08`); T2 on a branch from it. Delivery strategy: `ask-on-risk`.
Test runner: `corepack pnpm test` (unit), `corepack pnpm test:integration` (Postgres and the S3 server in containers; `--browser` adds the Chromium probes).

## Specs

Quoted from `docs_plan/PLAN_DE_DESARROLLO.md`, sections "4. Estados, baja y eliminación", "3. Lugares y carros", "6. Registro de personas" and "Semanas 8 a 9", unless marked otherwise.

- S1. "Transacciones atómicas de movimiento: Asignación a una persona activa del registro de personas, Devolución a cuartel/bodega y Traslado entre unidades o estantes (`I-06`)."
- S2. "Bloqueo por índice único parcial: restricción física a nivel PostgreSQL que impide tener más de una asignación activa sobre un mismo ítem."
- S3. "Idempotencia mediante cabecera o campo `operacion_id` para reintentos seguros (`I-07`)."
- S4. "\"Asignado\" no es un estado: se deduce de los movimientos. Solo se asigna un activo `OPERATIVO`." and "U-05: Máquina de estados de movimientos (prohibido asignar equipo ya asignado o en mantención)."
- S5. "Estado activa o inactiva: una persona inactiva no recibe material nuevo, y su historial se conserva."
- S6. "Al trasladar un carro, su contenido se mueve con él." Each asset stays in a place or inside a cart, never both.
- S7. "I-06: Atomicidad transaccional: fallo al registrar movimiento revierte cambio de estado del activo." and "I-07: Idempotencia en endpoints de mutación con operacion_id repetido."
- S8. Deletion (existing rule, now reachable): "Sin movimientos ni mantenciones, y sin activos en su interior".
- S9. Design approved by the user (L1-L3), as proposed:
  - S9.1 "Cada movimiento queda en una bitácora que no se modifica nunca. Guarda la persona, de dónde a dónde, la fecha, quién lo registró y una nota opcional."
  - S9.2 "La asignación puede llevar una **fecha comprometida de devolución** opcional."
  - S9.3 "No se asigna un activo dado de baja, en mantención, ya asignado ni un carro." and "No se le asigna nada a una persona inactiva."
  - S9.4 "Un activo asignado no se puede trasladar ni dar de baja hasta que vuelva."
  - S9.5 "Mientras está asignado, el activo conserva su lugar de origen y en su ficha se ve \"Asignado a X\". Al devolverlo se elige a qué lugar vuelve."
  - S9.6 "el formulario de edición deja de cambiar el lugar o el carro, que solo se mueven con un traslado. [...] Al crear un activo se sigue eligiendo dónde está."
  - S9.7 "Cada movimiento también queda en la auditoría, solo con identificadores."
  - S9.8 Web: "En la ficha del activo: con quién está, los botones Asignar, Devolver y Trasladar, y su historial de movimientos." and "En la ficha de la persona: qué tiene asignado."
  - S9.9 Permission (L2): `Administrador`, `EncargadoMaterial` and `Operador` record movements with a permission of its own, separate from `inventory:manage`. The code already has `movement:record` with those roles (`apps/api/src/modules/identidad/http/access.ts`).
- S10. Assumptions, to confirm in T1 and state in the PR:
  - S10.1 A deleted asset, a person, place or cart of another organization or that does not exist answers 404; a rule of S4, S5, S9.3, S9.4 broken answers 409; a malformed body answers 400.
  - S10.2 A repeated `operationId` with the same request answers the movement already recorded and records nothing; the same `operationId` with a different request answers 409.
  - S10.3 The movement's date is the server's, not sent. A due date cannot be before today.
  - S10.4 Returning an asset that is not assigned answers 409. A return that does not name a place sends it back to the place it kept.
  - S10.5 Transferring to where it already is answers 409. A transfer into a cart follows the existing cart rules (a live Material Mayor in a place, one level only, not itself).
  - S10.6 Reading the history and who holds an asset needs `read`.
- S11. API shape (assumptions of T1, from the map of L4; change only with a Log entry):
  - S11.1 Two tables. `Movement` is append-only (insert and select for the app role; a trigger refuses update, delete and truncate, as `AuditEvent` does): organization, `operationId` (UUID, unique in the organization), kind (`ASIGNACION`, `DEVOLUCION`, `TRASLADO`), asset, person (assignment only), from place or cart, to place or cart (return and transfer), due day (assignment only), note, the account that recorded it, `createdAt`. `Assignment` is what is held now: organization, asset, person, the movement that opened it and the one that closed it (null while held), due day; a partial unique index on the asset where it is not closed (S2); the app role may update only the closing column. Checks in the migration keep each kind's columns consistent. RLS and grants as in `9f_people` and `9h_asset_photos`; migration `9i_movements`.
  - S11.2 One route records any kind: `POST /api/v1/organizations/:organizationId/assets/:assetId/movements`, `movement:record`, trusted origin, JSON `{ operationId, kind: "assignment" | "return" | "transfer", personId?, placeId?, containerId?, dueOn?, note? }`. It answers 201 with `{ movement }`, or 200 with the movement already recorded for a repeated request (S10.2). One route suits the offline queue of Fase 2.
  - S11.3 `GET .../assets/:assetId/movements` (`read`, `no-store`): `{ holder: { personId, since, dueOn } | null, movements: [...] }`, newest first, all of them. `GET .../people/:personId/holdings` (`read`, `no-store`): the assets the person holds now, with code, name, since and due day.
  - S11.4 A movement answers its id, kind, asset, person, from and to, due day, note and `recordedAt`; not the account that recorded it.
  - S11.5 Assignment keeps the asset where it is (S9.5). A return names a place or a cart, or neither to leave it where it was kept. A transfer names exactly one place or cart and moves the asset with the existing rules for where an asset can be (`inventario` exports the function that changes the location, so the transfer and the creation keep one set of rules); a cart's contents follow it because they have no place of their own.
  - S11.6 Refusals (409): assignment of an asset that is not `OPERATIVO`, already assigned or of the Material Mayor group, or to an inactive person; return of an asset not assigned; transfer of an assigned or decommissioned asset, or to where it already is; baja of an assigned asset; deletion of an asset with any movement (S8). The edit of an asset refuses `placeId` and `containerId` with 400 (S9.6).
  - S11.7 The due day is `YYYY-MM-DD`, not before today as the server counts it (UTC, as the baja). The note follows the limits of the baja reason. The audit records `movement.assigned`, `movement.returned` and `movement.transferred` with identifiers only: never the note (free text, which may name people).
  - S11.8 Module `movimientos` (dominio, aplicacion, http), wired in `app.ts`. It may import `inventario`, `organizaciones`, `identidad` and `auditoria` through their indexes. `inventario` reads the movement tables only through the transaction to refuse a baja or a deletion.

## Tasks

- T1 (S1-S8, S9.1-S9.7, S9.9, S10). API: migration (movements table, partial unique index, idempotency key, RLS), the three operations, history and holder reads, people's holdings read, the existing rules changed (baja, deletion, edit of location), audit, tests, probe, README. Route: inline. Risk: item 1 (a migration and a change in what an existing edit stores) and item 3 (the edit of an asset stops accepting a place or a cart). Status: in progress.
- T2 (S9.5, S9.6, S9.8). Web: holder, Asignar/Devolver/Trasladar, history, the edit form without location, the person's holdings, Chromium probe, README. Route: inline. Status: pending.
- T3. Excel import: designed after T2 (open point: whether it accepts decommissioned assets). Status: pending.

## Log

- L1 (2026-12-04, user): "vamos con el diseño de movimientos" (after the recap of what is left of the plan).
- L2 (2026-12-04, user): "vamos con tu recomendación", answering "¿Quién puede registrar movimientos? Yo recomiendo `Administrador`, `EncargadoMaterial` **y** `Operador`, con un permiso nuevo y separado del de administrar el inventario."
- L3 (2026-12-04, user): "aprueba el diseño", answering "¿Apruebo el diseño y arranco con la implementación?". Branch `feat/movements-api` from `main` (`d114f08`). The closing line of `odd/tasks/inventory-labels.md` (L16) was written on `main` and travels in this branch.
- L4 (2026-12-04, map of the API by a read-only explorer). `movement:record` already exists for the three roles; nothing checks `Person.active` today; migrations sort by name, so the next is `9i_`; append-only precedent is `8_audit_events`; a new table needs `MODELS` and `DELEGATES` entries in `common/organization-scope.ts`, audit actions need `ENTITY_TYPES`, and a new controller needs its routes in `test/route-access-sweep.test.cjs`. `deleteAsset` already says movements will be added to what blocks a deletion. Written down as S11.
- L5 (2026-12-04, route). T1 goes to one bounded writer by the long-session backstop: the parent context is near its advisory limit after delivery 6 and this design. One unit, not split.
