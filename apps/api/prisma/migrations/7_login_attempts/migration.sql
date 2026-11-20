CREATE TABLE "LoginAttempt" (
    "identityHash" TEXT NOT NULL,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "blockedUntil" TIMESTAMP(3),
    CONSTRAINT "LoginAttempt_pkey" PRIMARY KEY ("identityHash")
);
