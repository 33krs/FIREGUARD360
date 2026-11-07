-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('Administrador', 'EncargadoMaterial', 'Operador', 'Consulta');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "accountId" UUID,
ADD COLUMN     "role" "UserRole" NOT NULL DEFAULT 'Consulta';

-- CreateTable
CREATE TABLE "Account" (
    "id" UUID NOT NULL,
    "emailCanonical" TEXT NOT NULL,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Account_emailCanonical_key" ON "Account"("emailCanonical");

-- CreateIndex
CREATE INDEX "User_accountId_idx" ON "User"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "User_organizationId_accountId_key" ON "User"("organizationId", "accountId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

