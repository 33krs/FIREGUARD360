-- What the app did without signal arrives later. A movement keeps when it was
-- done apart from when it arrived (`createdAt`, which keeps ordering the log);
-- an inspection stays dated when it was done, and keeps when it arrived. Both
-- are null for what is recorded at once. No check compares them with the other
-- column: one is read from the API's clock and the other from the database's.
ALTER TABLE "Movement" ADD COLUMN "occurredAt" TIMESTAMPTZ(6);
ALTER TABLE "Inspection" ADD COLUMN "receivedAt" TIMESTAMPTZ(3);
