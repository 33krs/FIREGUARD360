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

## Tasks

- T1 (S1-S8, S9.1-S9.7, S9.9, S10). API: migration (movements table, partial unique index, idempotency key, RLS), the three operations, history and holder reads, people's holdings read, the existing rules changed (baja, deletion, edit of location), audit, tests, probe, README. Route: inline. Risk: item 1 (a migration and a change in what an existing edit stores) and item 3 (the edit of an asset stops accepting a place or a cart). Status: in progress.
- T2 (S9.5, S9.6, S9.8). Web: holder, Asignar/Devolver/Trasladar, history, the edit form without location, the person's holdings, Chromium probe, README. Route: inline. Status: pending.
- T3. Excel import: designed after T2 (open point: whether it accepts decommissioned assets). Status: pending.

## Log

- L1 (2026-12-04, user): "vamos con el diseño de movimientos" (after the recap of what is left of the plan).
- L2 (2026-12-04, user): "vamos con tu recomendación", answering "¿Quién puede registrar movimientos? Yo recomiendo `Administrador`, `EncargadoMaterial` **y** `Operador`, con un permiso nuevo y separado del de administrar el inventario."
- L3 (2026-12-04, user): "aprueba el diseño", answering "¿Apruebo el diseño y arranco con la implementación?". Branch `feat/movements-api` from `main` (`d114f08`). The closing line of `odd/tasks/inventory-labels.md` (L16) was written on `main` and travels in this branch.
