-- Maintenance: the plans that say what is done to the assets and how often, and
-- the work orders that do it or answer a failure. An asset is EN_MANTENCION only
-- while it has an open order, so every asset that is in maintenance today gets
-- one, with a reason that says where it comes from.
-- The foreign keys include the organization, as the other tables' do, so a row
-- can never name another organization's asset, category or plan.
-- All of it or nothing: Prisma does not run a migration in a transaction, and a
-- half-applied one could not be run again.
BEGIN;

-- Nothing about an asset changes while the orders are made from the states it
-- has now: an API that is still running waits for the end of this and then
-- finds its states and its orders together.
LOCK TABLE "Asset" IN SHARE MODE;

-- CreateEnum
CREATE TYPE "WorkOrderKind" AS ENUM ('PREVENTIVA', 'CORRECTIVA');

-- CreateEnum
CREATE TYPE "WorkOrderStatus" AS ENUM ('ABIERTA', 'REALIZADA', 'ANULADA');

-- CreateTable
CREATE TABLE "MaintenancePlan" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "categoryId" UUID,
    "assetId" UUID,
    "intervalMonths" INTEGER,
    "intervalDays" INTEGER,
    "firstDate" DATE NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "MaintenancePlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkOrder" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "kind" "WorkOrderKind" NOT NULL,
    "planId" UUID,
    "reason" TEXT,
    "status" "WorkOrderStatus" NOT NULL DEFAULT 'ABIERTA',
    "doneOn" DATE,
    "openedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "openedByAccountId" UUID,
    "closedAt" TIMESTAMPTZ(3),
    "closedByAccountId" UUID,

    CONSTRAINT "WorkOrder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MaintenancePlan_organizationId_categoryId_idx" ON "MaintenancePlan"("organizationId", "categoryId");

-- CreateIndex
CREATE INDEX "MaintenancePlan_organizationId_assetId_idx" ON "MaintenancePlan"("organizationId", "assetId");

-- CreateIndex
CREATE UNIQUE INDEX "MaintenancePlan_organizationId_id_key" ON "MaintenancePlan"("organizationId", "id");

-- CreateIndex
CREATE INDEX "WorkOrder_organizationId_assetId_idx" ON "WorkOrder"("organizationId", "assetId");

-- CreateIndex
CREATE INDEX "WorkOrder_organizationId_planId_assetId_idx" ON "WorkOrder"("organizationId", "planId", "assetId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrder_organizationId_id_key" ON "WorkOrder"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "MaintenancePlan" ADD CONSTRAINT "MaintenancePlan_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaintenancePlan" ADD CONSTRAINT "MaintenancePlan_organizationId_categoryId_fkey" FOREIGN KEY ("organizationId", "categoryId") REFERENCES "Category"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaintenancePlan" ADD CONSTRAINT "MaintenancePlan_organizationId_assetId_fkey" FOREIGN KEY ("organizationId", "assetId") REFERENCES "Asset"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_organizationId_assetId_fkey" FOREIGN KEY ("organizationId", "assetId") REFERENCES "Asset"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_organizationId_planId_fkey" FOREIGN KEY ("organizationId", "planId") REFERENCES "MaintenancePlan"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A plan covers a category or one asset, and repeats in months or in days, never
-- both and never neither. The limits are a hundred years either way; the first
-- date is a day of the years every date of the API has.
ALTER TABLE "MaintenancePlan"
  ADD CONSTRAINT "MaintenancePlan_name_check"
    CHECK (char_length("name") BETWEEN 1 AND 100),
  ADD CONSTRAINT "MaintenancePlan_covers_check"
    CHECK (("categoryId" IS NULL) <> ("assetId" IS NULL)),
  ADD CONSTRAINT "MaintenancePlan_interval_check"
    CHECK (
      ("intervalMonths" IS NULL) <> ("intervalDays" IS NULL)
      AND ("intervalMonths" IS NULL OR "intervalMonths" BETWEEN 1 AND 1200)
      AND ("intervalDays" IS NULL OR "intervalDays" BETWEEN 1 AND 36500)
    ),
  ADD CONSTRAINT "MaintenancePlan_firstDate_check"
    CHECK ("firstDate" BETWEEN '1000-01-01' AND '9999-12-31');

-- A preventive order belongs to a plan and has no reason; a corrective one is
-- the other way round. An open order has not been carried out nor closed; a
-- carried out one has its day; a cancelled one has none; both say when and by
-- whom they were closed.
ALTER TABLE "WorkOrder"
  ADD CONSTRAINT "WorkOrder_kind_check"
    CHECK (
      CASE "kind"
        WHEN 'PREVENTIVA' THEN "planId" IS NOT NULL AND "reason" IS NULL
        ELSE "planId" IS NULL AND "reason" IS NOT NULL
      END
    ),
  ADD CONSTRAINT "WorkOrder_reason_check"
    CHECK ("reason" IS NULL OR char_length("reason") BETWEEN 1 AND 500),
  ADD CONSTRAINT "WorkOrder_status_check"
    CHECK (
      CASE "status"
        WHEN 'ABIERTA' THEN
          "doneOn" IS NULL AND "closedAt" IS NULL AND "closedByAccountId" IS NULL
        WHEN 'REALIZADA' THEN
          "doneOn" IS NOT NULL AND "closedAt" IS NOT NULL
          AND "closedByAccountId" IS NOT NULL
        ELSE
          "doneOn" IS NULL AND "closedAt" IS NOT NULL
          AND "closedByAccountId" IS NOT NULL
      END
    ),
  ADD CONSTRAINT "WorkOrder_doneOn_check"
    CHECK ("doneOn" IS NULL OR "doneOn" BETWEEN '1000-01-01' AND '9999-12-31');

-- An order is closed once and then it is final, not even by hand with the API's
-- own role. Like the log of movements', this holds in replica mode.
CREATE FUNCTION "reject_closed_work_order_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A closed work order cannot be changed';
END;
$$;

CREATE TRIGGER "WorkOrder_closed_is_final"
BEFORE UPDATE ON "WorkOrder"
FOR EACH ROW WHEN (OLD."status" <> 'ABIERTA')
EXECUTE FUNCTION "reject_closed_work_order_change"();

ALTER TABLE "WorkOrder" ENABLE ALWAYS TRIGGER "WorkOrder_closed_is_final";

-- Row-level security, as in 9a_inventory_categories_places: the API's user
-- reaches only the organization its transaction declared. Nothing is removed.
-- A plan keeps what it covers; an order keeps what it is for and who opened it,
-- and only changes by being closed.
GRANT SELECT, INSERT, UPDATE ("name", "intervalMonths", "intervalDays", "firstDate", "active")
  ON "MaintenancePlan" TO fireguard_app;
GRANT SELECT, INSERT, UPDATE ("status", "doneOn", "closedAt", "closedByAccountId")
  ON "WorkOrder" TO fireguard_app;

ALTER TABLE "MaintenancePlan" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "MaintenancePlan" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

ALTER TABLE "WorkOrder" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "WorkOrder" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

-- Every asset that is in maintenance now, and not deleted, gets an open
-- corrective order that says so, and the audit records it as opened by no
-- account. What the application writes for the same event is the same record.
WITH opened AS (
  INSERT INTO "WorkOrder" ("id", "organizationId", "assetId", "kind", "reason")
  SELECT gen_random_uuid(), "organizationId", "id", 'CORRECTIVA',
    'Activo en mantención antes de las órdenes de trabajo'
  FROM "Asset"
  WHERE "state" = 'EN_MANTENCION' AND "deletedAt" IS NULL
  RETURNING "id", "organizationId", "assetId"
)
INSERT INTO "AuditEvent" ("id", "organizationId", "action", "entityType", "entityId", "after")
SELECT gen_random_uuid(), "organizationId", 'work_order.opened', 'WorkOrder', "id",
  jsonb_build_object(
    'assetId', "assetId",
    'kind', 'CORRECTIVA',
    'planId', NULL,
    'assetState', 'EN_MANTENCION'
  )
FROM opened;

COMMIT;
