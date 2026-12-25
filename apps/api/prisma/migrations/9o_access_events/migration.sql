-- Who entered, left or was locked out, kept for 12 months.
CREATE TYPE "AccessKind" AS ENUM ('login', 'logout', 'lockout');

CREATE TABLE "AccessEvent" (
    "id" UUID NOT NULL,
    -- Null when the locked email has no account. No foreign key: a record stays
    -- after the account is erased, and then names nobody.
    "accountId" UUID,
    "kind" "AccessKind" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "AccessEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AccessEvent_createdAt_idx" ON "AccessEvent"("createdAt");

-- The API only adds records.
GRANT INSERT ON "AccessEvent" TO fireguard_app;

-- The one way it removes them, and only those past their time. It runs as the
-- owner, with "pg_temp" last in its search path, like the functions above it.
CREATE FUNCTION "purge_access_events"() RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  DELETE FROM "AccessEvent"
  WHERE "createdAt" < clock_timestamp() - interval '12 months'
$$;

REVOKE ALL ON FUNCTION "purge_access_events"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "purge_access_events"() TO fireguard_app;
