-- What the app did without signal and was refused, because things were no
-- longer as the phone knew them: kept for who manages the inventory, who marks
-- each one as reviewed. All of it or nothing.
BEGIN;

CREATE TYPE "DiscrepancyKind" AS ENUM ('ASIGNACION', 'DEVOLUCION', 'INSPECCION');

CREATE TABLE "Discrepancy" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "operationId" UUID NOT NULL,
    "actorAccountId" UUID NOT NULL,
    "actorRole" "UserRole" NOT NULL,
    "kind" "DiscrepancyKind" NOT NULL,
    "assetId" UUID NOT NULL,
    "asked" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "closedAt" TIMESTAMPTZ(3),
    "closedByAccountId" UUID,

    CONSTRAINT "Discrepancy_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Discrepancy_organizationId_id_key" ON "Discrepancy"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Discrepancy_organizationId_operationId_key" ON "Discrepancy"("organizationId", "operationId");

-- CreateIndex
CREATE INDEX "Discrepancy_organizationId_closedAt_createdAt_idx" ON "Discrepancy"("organizationId", "closedAt", "createdAt");

-- AddForeignKey
ALTER TABLE "Discrepancy" ADD CONSTRAINT "Discrepancy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Discrepancy" ADD CONSTRAINT "Discrepancy_organizationId_assetId_fkey" FOREIGN KEY ("organizationId", "assetId") REFERENCES "Asset"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Who closed it and when go together.
ALTER TABLE "Discrepancy"
  ADD CONSTRAINT "Discrepancy_closure_check"
    CHECK (("closedAt" IS NULL) = ("closedByAccountId" IS NULL));

-- Row-level security, as in 9a_inventory_categories_places. What was asked is
-- never changed or removed: the API's user only marks it as reviewed.
GRANT SELECT, INSERT, UPDATE ("closedAt", "closedByAccountId")
  ON "Discrepancy" TO fireguard_app;

ALTER TABLE "Discrepancy" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "Discrepancy" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

COMMIT;
