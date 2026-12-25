-- The erasure of a person's personal data (Ley 21.719): the name is replaced and
-- the RUT removed, while the row stays for the movements that point at it. It
-- cannot be undone. All of it or nothing.
BEGIN;

ALTER TABLE "Person"
  ADD COLUMN "erasedAt" TIMESTAMPTZ(3),
  ALTER COLUMN "rut" DROP NOT NULL;

-- Only an erased person has no RUT, and nothing of them is left.
ALTER TABLE "Person"
  ADD CONSTRAINT "Person_erasure_check" CHECK (
    ("rut" IS NULL) = ("erasedAt" IS NOT NULL)
    AND ("erasedAt" IS NULL OR (
      "name" = 'Persona eliminada' AND "nameKey" = 'persona eliminada'
      AND NOT "active" AND "userId" IS NULL
    ))
  );

CREATE FUNCTION "reject_erased_person_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'An erased person cannot be changed';
END;
$$;

CREATE TRIGGER "Person_erased_is_final"
BEFORE UPDATE ON "Person"
FOR EACH ROW WHEN (OLD."erasedAt" IS NOT NULL)
EXECUTE FUNCTION "reject_erased_person_change"();

ALTER TABLE "Person" ENABLE ALWAYS TRIGGER "Person_erased_is_final";

GRANT UPDATE ("erasedAt") ON "Person" TO fireguard_app;

COMMIT;
