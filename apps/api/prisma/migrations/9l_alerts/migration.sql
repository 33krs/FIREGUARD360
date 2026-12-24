-- Alerts raised by the daily job, and the days already run for each
-- organization. All or nothing: a failure leaves no table behind.
BEGIN;

CREATE TYPE "AlertKind" AS ENUM ('MANTENCION', 'VENCIMIENTO', 'PRESTAMO', 'INSPECCION');
CREATE TYPE "AlertStage" AS ENUM ('DIAS_30', 'DIAS_15', 'DIAS_7', 'VENCIDO', 'INMEDIATA');

CREATE TABLE "Alert" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "kind" "AlertKind" NOT NULL,
    "stage" "AlertStage" NOT NULL,
    "subjectId" UUID NOT NULL,
    "referenceOn" DATE NOT NULL,
    "raisedOn" DATE NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AlertRun" (
    "organizationId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "AlertRun_pkey" PRIMARY KEY ("organizationId", "day")
);

CREATE UNIQUE INDEX "Alert_organizationId_id_key" ON "Alert"("organizationId", "id");
CREATE UNIQUE INDEX "Alert_cause_key" ON "Alert"("organizationId", "assetId", "kind", "subjectId", "referenceOn", "stage");
CREATE INDEX "Alert_organizationId_raisedOn_idx" ON "Alert"("organizationId", "raisedOn");

ALTER TABLE "Alert" ADD CONSTRAINT "Alert_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_organizationId_assetId_fkey" FOREIGN KEY ("organizationId", "assetId") REFERENCES "Asset"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AlertRun" ADD CONSTRAINT "AlertRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The application only adds and reads.
GRANT SELECT, INSERT ON "Alert", "AlertRun" TO fireguard_app;

ALTER TABLE "Alert" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "Alert" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

ALTER TABLE "AlertRun" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "AlertRun" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

-- The only read across organizations the job makes: which ones still have the
-- run of a day to do. It answers identifiers and nothing else; the rest is read
-- inside each organization.
CREATE FUNCTION "organizations_due_for_alerts"("runDay" date)
RETURNS TABLE ("organizationId" uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT o."id"
  FROM "Organization" o
  WHERE NOT EXISTS (
    SELECT 1 FROM "AlertRun" r
    WHERE r."organizationId" = o."id" AND r."day" = "runDay"
  )
  ORDER BY o."id"
$$;

REVOKE ALL ON FUNCTION "organizations_due_for_alerts"(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "organizations_due_for_alerts"(date) TO fireguard_app;

COMMIT;
