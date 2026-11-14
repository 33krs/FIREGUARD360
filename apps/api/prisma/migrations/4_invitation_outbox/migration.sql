-- CreateTable
CREATE TABLE "InvitationOutbox" (
    "invitationId" UUID NOT NULL,
    "encryptedToken" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "InvitationOutbox_pkey" PRIMARY KEY ("invitationId")
);

-- AddForeignKey
ALTER TABLE "InvitationOutbox" ADD CONSTRAINT "InvitationOutbox_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "Invitation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
