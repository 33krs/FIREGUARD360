# Maintenance and inspections

Objective: maintenance plans, work orders and inspection checklists (weeks 10-11 of the plan, after the Excel import).
Branches: `feat/maintenance-api` from `main` (`5f69546`); later tasks on branches from it. Delivery strategy: `ask-on-risk`.
Test runner: `corepack pnpm test` (unit), `corepack pnpm test:integration` (Postgres and the S3 server in containers; `--browser` adds the Chromium probes).

## Specs

Quoted from `docs_plan/PLAN_DE_DESARROLLO.md`, section "Semanas 10 a 11", unless marked otherwise.

- S1. "Planes de mantención periódicos vinculados por categoría o activo específico (ej. prueba hidrostática de cilindros ERA cada 5 años, cambio de aceite de motobomba cada 6 meses)."
- S2. "Órdenes de trabajo automáticas y manuales."
- S3. "Checklists dinámicas de inspección con registro de resultados y firmas digitales del inspector."
- S4. "Disparador automático: si una inspección marca un ítem crítico como fallido, el activo pasa de inmediato a estado `EN_MANTENCION` y genera una orden de trabajo correctiva (`I-08`, `E-03`)." With "I-08: Disparo de orden correctiva y pase a \"EN_MANTENCION\" ante checklist reprobada."
- S5. "Cálculo estricto de fechas con soporte de zona horaria `America/Santiago` e inyección de reloj simulado (`U-04`)."
- S6. Deletion of an asset requires "Sin movimientos ni mantenciones, y sin activos en su interior" (section "4. Estados, baja y eliminación").
- S7. Approved design (L2, L3), proposed in Spanish to the user:
  - S7.1 Plans: "Tienen nombre, se aplican a una categoría (sus activos actuales y futuros, menos los de baja) o a un activo puntual, y se repiten cada N meses o cada N días." "La próxima fecha es la última mantención realizada más el intervalo. Si nunca se hizo, vale la \"primera fecha\" del plan." "La historia se carga registrando una mantención ya hecha, con fecha pasada." "Las fechas son de calendario en America/Santiago: 31/01 + 1 mes = 28/02."
  - S7.2 Work orders: "Pueden ser preventivas (de un plan) o correctivas (de una inspección o creadas a mano)." "Una orden queda abierta hasta que se marca **realizada** o **anulada**." "Una preventiva realizada mueve la próxima fecha del plan; una anulada no." "Una mantención rápida, como un cambio de aceite, se registra directo como realizada."
  - S7.3 Due list: "Una lista calculada de mantenciones vencidas y por vencer. No se generan órdenes solas: el job diario y los avisos son de la semana 12. En este bloque, lo \"automático\" es la orden correctiva que se abre cuando falla un ítem crítico."
  - S7.4 Inspections: "Cada categoría tiene una **pauta**: ítems en orden, algunos marcados como críticos." "En cada ítem se marca Cumple, No cumple o No aplica. \"No cumple\" exige una nota." "Se guarda el texto del ítem tal como estaba ese día, y la inspección no se puede editar después." "**Si falla un ítem crítico**, en la misma operación el activo pasa a `EN_MANTENCION` y se abre una correctiva con los ítems fallidos (I-08)." "No se inspeccionan activos dados de baja."
  - S7.5 Signature: "La inspección queda firmada por la cuenta que la registra, con nombre, rol y hora del servidor; no se edita y queda auditada. La firma manuscrita en pantalla queda para la fase 3, como dice el plan."
  - S7.6 Existing behaviour: "Un activo con órdenes o inspecciones no se puede eliminar, solo dar de baja." "No se da de baja un activo con una orden abierta." "Un activo asignado puede entrar en mantención sin que lo devuelvan: el estado y quién lo tiene siguen siendo independientes."
  - S7.7 State tied to orders (L2): "Un activo está EN_MANTENCION solo mientras tiene una orden abierta, y al cerrar la última vuelve a OPERATIVO. La ficha deja de cambiar el estado: \"Enviar a mantención\" abre una correctiva. Crear o importar un activo en mantención le abre una orden. Los activos que hoy están en mantención reciben una orden al migrar. Así, todo período en mantención tiene motivo y cierre."
  - S7.8 Out of scope: "avisos y correos (semana 12), firma manuscrita, fotos en las órdenes, costos y proveedores de mantención."
- S8. Permissions already defined in `apps/api/src/modules/identidad/http/access.ts`: `maintenance:manage` (`Administrador`, `EncargadoMaterial`) for plans, checklists and work orders; `inspection:record` (also `Operador`) to record inspections; `read` to see them. Assumption: a corrective order opened by "Enviar a mantención" needs `maintenance:manage`.

## Tasks

- T1 (S1, S2, S5, S6, S7.1-S7.3, S7.6, S7.7, S8). API: module `mantenciones`, migration (plans, work orders, orders for assets in maintenance today), plans, orders, due list, state tied to orders in asset creation, edit, import, deletion and decommission; tests, README. Route: delegated (context backstop). Status: built and verified (`4a0ecbb`..`73008c7`, L4, L5); native review next.
- T2 (S3, S4, S7.4, S7.5, S8). API: checklists per category, inspections, critical failure trigger; tests, README. Status: pending.
- T3 (S7.1-S7.3, S7.7). Web: plans, orders, due list, "Enviar a mantención", asset form without state; Chromium probe, README. Status: pending.
- T4 (S3, S4, S7.4, S7.5). Web: checklists and inspections; Chromium probe (E-03 up to the order), README. Status: pending.

## Log

- L1 (2026-12-05). User: "mergeado, arrancamos con el diseño".
- L2 (2026-12-05). Design proposed (S7). Question on EN_MANTENCION and orders; user chose "Ligado a órdenes (Recomendado)".
- L3 (2026-12-05). User: "apruebo el diseño". Risk items expected: 1 (migration changes stored assets' orders and state), 3 (asset form, creation and import change behaviour on purpose), 4 (state changes under the organization lock).
- L4 (2026-12-06, T1 built). Eight commits `4a0ecbb`..`73008c7`: migration `9j_maintenance` (plans, work orders, RLS, an open corrective order for each asset in maintenance), date rules and due list, plans, work orders, routes, state tied to orders, HTTP probe, README. Writer's choices: `mantenciones` sits below `inventario`, which calls its seams; editing to the same state is accepted and changes nothing, another state answers 400; an order recorded already done does not change the state; audit events carry no reasons or plan names; refusals 409 `asset_decommissioned`, `plan_archived`, `asset_not_covered`, `order_closed`; orders listed 50 per page. The web asset form stops sending the state on edit (minimal change; screens are T3). Differential against `main`: only the intended changes (editing to another state 400, decommission or delete of an asset in maintenance 409, `work_order.opened` events). Checks at `73008c7`: typecheck, lint, format, architecture and audit clean; unit 675 pass, 1 skipped; integration with browser 70/70 (rerun by the parent after a session restart lost the writer's run). `b4c72b7` has about 1,500 changed lines. Risk: items 1, 3 and 4, so an independent verifier follows.
- L5 (2026-12-06, T1 verification). Independent verifier: no blockers, every S# of T1 met. Migration tried on a baseline database filled through the baseline API (3 organizations, 291 assets, 114 in maintenance of which 6 deleted or decommissioned): exactly 108 open orders, every other table byte-identical, RLS and grants like `Movement`, all-or-nothing on failure, README recovery works, re-running safe. Differential (84 steps): only the intended differences. Concurrency (360 random batches): the invariant held and no 5xx. Date math matched independent references (DST, month ends, leap years).
- L6 (follow-ups of T1, not done). A running API can deadlock with the migration (an import that creates a category, then an asset): the import answers 500 and the migration succeeds; the README says a running API waits, so it should say to stop the API first. An order recorded already done can show `closedAt` 1-2 ms before `openedAt`. A plan sent with `active:false` is created active. An asset whose only maintenance record is its own plan can be deleted, leaving the plan unseen. The due list and the plans are not paginated. Creating an asset in maintenance opens an order under `inventory:manage` only (every role with it also has `maintenance:manage` today).
