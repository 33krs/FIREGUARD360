-- Every asset gets the token its QR carries, deleted ones included: 128 random
-- bits as 22 base64url characters without padding, as the application writes
-- them (inventario/dominio/qr-token).
--
-- "gen_random_uuid" draws from the server's cryptographically strong source and
-- is built in, so no extension is needed. A UUID has 6 fixed bits, so two are
-- hashed together and 16 bytes of the result are kept. Each row gets its own.
-- All of it or nothing: Prisma does not run a migration in a transaction, and a
-- half-applied one could not be run again. An API still running that adds an
-- asset meanwhile waits and then fails, instead of leaving a row without token.
BEGIN;

ALTER TABLE "Asset" ADD COLUMN "qrToken" TEXT;

UPDATE "Asset" SET "qrToken" = rtrim(
  translate(
    encode(
      substring(
        sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()))
        FROM 1 FOR 16
      ),
      'base64'
    ),
    '+/', '-_'
  ),
  '='
);

ALTER TABLE "Asset" ALTER COLUMN "qrToken" SET NOT NULL;

CREATE UNIQUE INDEX "Asset_qrToken_key" ON "Asset"("qrToken");

-- The API may replace it, as it may change what 9b_inventory_assets lists.
-- Reading and adding are granted for the whole table.
GRANT UPDATE ("qrToken") ON "Asset" TO fireguard_app;

-- A scan knows only the token. Like "organization_of_invitation_token", this
-- returns the least the caller needs to enter one organization: whose the asset
-- is, if it was not deleted. Membership is checked inside that organization.
CREATE FUNCTION "organization_of_qr_token"(qr_token text)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT "organizationId" FROM "Asset"
  WHERE "qrToken" = qr_token AND "deletedAt" IS NULL
$$;

REVOKE ALL ON FUNCTION "organization_of_qr_token"(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "organization_of_qr_token"(text) TO fireguard_app;

COMMIT;
