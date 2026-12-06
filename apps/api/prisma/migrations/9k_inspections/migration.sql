-- Inspections: what is looked at when an asset of a category is inspected (the
-- checklist), and what was found each time (the inspection, signed and kept for
-- good). A failed critical item opens a corrective order, so an inspection
-- names it.
-- The foreign keys include the organization, as the other tables' do, so a row
-- can never name another organization's asset, category or order.
-- All of it or nothing: Prisma does not run a migration in a transaction, and a
-- half-applied one could not be run again.
BEGIN;

-- CreateEnum
CREATE TYPE "InspectionOutcome" AS ENUM ('APROBADA', 'REPROBADA');

-- CreateTable
CREATE TABLE "Checklist" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "items" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "Checklist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Inspection" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "operationId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "inspectorAccountId" UUID NOT NULL,
    "inspectorRole" "UserRole" NOT NULL,
    "outcome" "InspectionOutcome" NOT NULL,
    "results" JSONB NOT NULL,
    "correctiveOrderId" UUID,
    "inspectedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "Inspection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Checklist_organizationId_id_key" ON "Checklist"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Checklist_organizationId_categoryId_key" ON "Checklist"("organizationId", "categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "Inspection_organizationId_id_key" ON "Inspection"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Inspection_organizationId_operationId_key" ON "Inspection"("organizationId", "operationId");

-- CreateIndex
CREATE INDEX "Inspection_organizationId_assetId_inspectedAt_idx" ON "Inspection"("organizationId", "assetId", "inspectedAt");

-- AddForeignKey
ALTER TABLE "Checklist" ADD CONSTRAINT "Checklist_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Checklist" ADD CONSTRAINT "Checklist_organizationId_categoryId_fkey" FOREIGN KEY ("organizationId", "categoryId") REFERENCES "Category"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inspection" ADD CONSTRAINT "Inspection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inspection" ADD CONSTRAINT "Inspection_organizationId_assetId_fkey" FOREIGN KEY ("organizationId", "assetId") REFERENCES "Asset"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Inspection" ADD CONSTRAINT "Inspection_organizationId_correctiveOrderId_fkey" FOREIGN KEY ("organizationId", "correctiveOrderId") REFERENCES "WorkOrder"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A checklist and the results of an inspection are lists of 1 to 50 items; the
-- shape of each item is the application's to read, and the same shape it keeps.
-- An inspection that failed a critical item opened an order, and only that one.
ALTER TABLE "Checklist"
  ADD CONSTRAINT "Checklist_items_check"
    CHECK (jsonb_typeof("items") = 'array' AND jsonb_array_length("items") BETWEEN 1 AND 50),
  ADD CONSTRAINT "Checklist_version_check"
    CHECK ("version" >= 1);

ALTER TABLE "Inspection"
  ADD CONSTRAINT "Inspection_results_check"
    CHECK (jsonb_typeof("results") = 'array' AND jsonb_array_length("results") BETWEEN 1 AND 50),
  ADD CONSTRAINT "Inspection_order_check"
    CHECK (("outcome" = 'REPROBADA') = ("correctiveOrderId" IS NOT NULL));

-- An inspection is final, even in replica mode, as the movements are. The table
-- owner can still disable this trigger or drop the table.
CREATE FUNCTION "reject_inspection_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Inspection is append-only';
END;
$$;

CREATE TRIGGER "Inspection_append_only"
BEFORE UPDATE OR DELETE OR TRUNCATE ON "Inspection"
FOR EACH STATEMENT EXECUTE FUNCTION "reject_inspection_change"();

ALTER TABLE "Inspection" ENABLE ALWAYS TRIGGER "Inspection_append_only";

-- Row-level security, as in 9a_inventory_categories_places: the API's user
-- reaches only the organization its transaction declared. A checklist is
-- replaced, never removed; an inspection is added and read.
GRANT SELECT, INSERT, UPDATE ("items", "version", "updatedAt")
  ON "Checklist" TO fireguard_app;
GRANT SELECT, INSERT ON "Inspection" TO fireguard_app;

ALTER TABLE "Checklist" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "Checklist" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

ALTER TABLE "Inspection" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "Inspection" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

COMMIT;
