-- The summary email of a day's alerts, one per recipient, sent with retries.
-- All or nothing: a failure leaves no table behind.
BEGIN;

CREATE TABLE "AlertEmail" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "claimedAt" TIMESTAMPTZ(3),
    "sentAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "AlertEmail_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AlertEmail_organizationId_id_key" ON "AlertEmail"("organizationId", "id");
CREATE UNIQUE INDEX "AlertEmail_organizationId_userId_day_key" ON "AlertEmail"("organizationId", "userId", "day");
CREATE INDEX "AlertEmail_sentAt_nextAttemptAt_idx" ON "AlertEmail"("sentAt", "nextAttemptAt");

ALTER TABLE "AlertEmail" ADD CONSTRAINT "AlertEmail_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AlertEmail" ADD CONSTRAINT "AlertEmail_organizationId_userId_fkey" FOREIGN KEY ("organizationId", "userId") REFERENCES "User"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The application queues, reads and records sends; it removes nothing itself.
GRANT SELECT, INSERT, UPDATE ("attempts", "nextAttemptAt", "claimedAt", "sentAt")
  ON "AlertEmail" TO fireguard_app;

ALTER TABLE "AlertEmail" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "AlertEmail" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

-- As "claim_due_invitation": marks one due email as being sent and says which
-- organization to enter to read it. Two days after it was queued it is left.
CREATE FUNCTION "claim_due_alert_email"()
RETURNS TABLE ("id" uuid, "organizationId" uuid, "claimedAt" timestamptz(3))
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH due AS (
    SELECT e."id"
    FROM "AlertEmail" e
    WHERE e."sentAt" IS NULL
      AND (e."claimedAt" IS NULL
        OR e."claimedAt" <= clock_timestamp() - interval '5 minutes')
      AND e."nextAttemptAt" <= clock_timestamp()
      AND e."createdAt" > clock_timestamp() - interval '2 days'
    ORDER BY e."nextAttemptAt", e."id"
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  UPDATE "AlertEmail" e
  SET "claimedAt" = clock_timestamp()
  FROM due
  WHERE e."id" = due."id"
  RETURNING e."id", e."organizationId", e."claimedAt"
$$;

REVOKE ALL ON FUNCTION "claim_due_alert_email"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "claim_due_alert_email"() TO fireguard_app;

COMMIT;
