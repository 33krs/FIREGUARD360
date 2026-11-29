-- Row-level security: the API connects as a member of "fireguard_app" and only
-- reaches the organization its transaction declared with "enter_organization".
-- The table owner is not subject to these policies (no FORCE), so migrations
-- and operator commands keep working; never give the owner to the API.

-- Roles belong to the whole server; a second database reuses the same one.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'fireguard_app') THEN
    CREATE ROLE fireguard_app NOLOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO fireguard_app;

-- Only what the API does, by table ("Asset" has no route yet). Locking a row
-- needs an UPDATE privilege on some column: "id" for accounts and
-- organizations, which leaves credentials and names untouched.
GRANT SELECT, INSERT, UPDATE ("id") ON "Account" TO fireguard_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "Session" TO fireguard_app;
GRANT SELECT, INSERT, UPDATE ON "LoginAttempt" TO fireguard_app;
GRANT SELECT, UPDATE ("id") ON "Organization" TO fireguard_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "User" TO fireguard_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "Asset" TO fireguard_app;
GRANT SELECT, INSERT, UPDATE ON "Invitation" TO fireguard_app;
GRANT SELECT, INSERT, UPDATE ON "InvitationOutbox" TO fireguard_app;
-- Audit records are only ever added.
GRANT SELECT, INSERT ON "AuditEvent" TO fireguard_app;

-- A changed "id" would cascade into every organization's rows and leave audit
-- records pointing nowhere, so nobody may change these two.
CREATE FUNCTION "refuse_id_change"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'An id cannot change' USING ERRCODE = '42501';
END
$$;

CREATE TRIGGER "Account_id_is_immutable" BEFORE UPDATE ON "Account"
  FOR EACH ROW WHEN (OLD."id" IS DISTINCT FROM NEW."id")
  EXECUTE FUNCTION "refuse_id_change"();
CREATE TRIGGER "Organization_id_is_immutable" BEFORE UPDATE ON "Organization"
  FOR EACH ROW WHEN (OLD."id" IS DISTINCT FROM NEW."id")
  EXECUTE FUNCTION "refuse_id_change"();

-- The organization the current transaction declared. An unset setting reads as
-- NULL, and as '' on a connection that set it before: both match no row.
CREATE FUNCTION "current_organization"() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid $$;

ALTER TABLE "Organization" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "Organization" TO fireguard_app
  USING ("id" = "current_organization"())
  WITH CHECK ("id" = "current_organization"());

ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "User" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

ALTER TABLE "Asset" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "Asset" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

ALTER TABLE "Invitation" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "Invitation" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

ALTER TABLE "AuditEvent" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "AuditEvent" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

-- A delivery has no organization column: it follows its invitation, which the
-- subquery only sees inside that invitation's organization.
ALTER TABLE "InvitationOutbox" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "InvitationOutbox" TO fireguard_app
  USING (EXISTS (
    SELECT 1 FROM "Invitation" i WHERE i."id" = "InvitationOutbox"."invitationId"
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "Invitation" i WHERE i."id" = "InvitationOutbox"."invitationId"
  ));

-- Declare the transaction's organization. Refused for a user that row-level
-- security would not restrict, so organization work never runs unprotected.
CREATE FUNCTION "enter_organization"(organization_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF EXISTS (
    SELECT FROM pg_roles
    WHERE rolname = current_user AND (rolsuper OR rolbypassrls)
  ) OR pg_has_role(
    current_user,
    (SELECT relowner FROM pg_class WHERE oid = '"User"'::regclass),
    'MEMBER'
  ) THEN
    RAISE EXCEPTION 'This database user is not restricted by row-level security'
      USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('app.organization_id', organization_id::text, true);
END
$$;

-- The only reads across organizations. They run as the owner and return the
-- least the caller needs to enter one organization. Their search path names
-- "pg_temp" last, so a caller's temporary table never stands in for theirs and
-- none of the caller's code runs as the owner.

-- Accepting knows only the token.
CREATE FUNCTION "organization_of_invitation_token"(token_hash text)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT "organizationId" FROM "Invitation" WHERE "tokenHash" = token_hash
$$;

-- Take one due delivery and mark it as being sent. The database clock is read
-- inside the query, so a revocation it can see is always in its past. A claim
-- older than five minutes belongs to a send that was interrupted.
CREATE FUNCTION "claim_due_invitation"()
RETURNS TABLE ("invitationId" uuid, "organizationId" uuid, "claimedAt" timestamp(3))
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH due AS (
    SELECT o."invitationId", i."organizationId"
    FROM "InvitationOutbox" o
    JOIN "Invitation" i ON i."id" = o."invitationId"
    WHERE o."sentAt" IS NULL
      AND (o."claimedAt" IS NULL
        OR o."claimedAt" <= clock_timestamp() - interval '5 minutes')
      AND o."nextAttemptAt" <= clock_timestamp()
      AND i."consumedAt" IS NULL AND i."expiresAt" > clock_timestamp()
    ORDER BY o."nextAttemptAt", o."invitationId"
    FOR UPDATE OF o SKIP LOCKED
    LIMIT 1
  )
  UPDATE "InvitationOutbox" o
  SET "claimedAt" = clock_timestamp()
  FROM due
  WHERE o."invitationId" = due."invitationId"
  RETURNING o."invitationId", due."organizationId", o."claimedAt"
$$;

REVOKE ALL ON FUNCTION "enter_organization"(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION "organization_of_invitation_token"(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "claim_due_invitation"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "current_organization"() TO fireguard_app;
GRANT EXECUTE ON FUNCTION "enter_organization"(uuid) TO fireguard_app;
GRANT EXECUTE ON FUNCTION "organization_of_invitation_token"(text) TO fireguard_app;
GRANT EXECUTE ON FUNCTION "claim_due_invitation"() TO fireguard_app;
