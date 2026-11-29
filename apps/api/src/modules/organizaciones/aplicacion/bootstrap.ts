import { PrismaClient } from "../../../generated/prisma/client";
import { recordAudit } from "../../auditoria";
import { normalizeEmail } from "../../../common/email";
import { hashPassword, verifyPassword } from "../../identidad";

interface BootstrapInput {
  organizationId: string;
  email: string;
  password: string;
}

/** Provision the first administrator; the caller enforces operator authorization. */
export async function bootstrapAdministrator(
  db: PrismaClient,
  input: BootstrapInput,
): Promise<void> {
  const email = normalizeEmail(input.email);
  if (!email) throw new Error("Bootstrap failed");

  await db.$transaction(async (tx) => {
    const organizations = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Organization" WHERE id = ${input.organizationId}::uuid FOR UPDATE
    `;
    if (organizations.length !== 1) throw new Error("Bootstrap failed");
    if (
      await tx.user.findFirst({
        where: { organizationId: input.organizationId, role: "Administrador" },
      })
    ) {
      throw new Error("Bootstrap failed");
    }

    const accounts = await tx.$queryRaw<
      { id: string; passwordHash: string | null }[]
    >`
      SELECT id, "passwordHash" FROM "Account" WHERE "emailCanonical" = ${email} FOR UPDATE
    `;
    let accountId: string;
    if (accounts.length) {
      const account = accounts[0];
      if (
        !account.passwordHash ||
        !(await verifyPassword(account.passwordHash, input.password))
      ) {
        throw new Error("Bootstrap failed");
      }
      accountId = account.id;
    } else {
      const account = await tx.account.create({
        data: {
          emailCanonical: email,
          passwordHash: await hashPassword(input.password),
        },
      });
      accountId = account.id;
    }
    const membership = await tx.user.create({
      data: {
        organizationId: input.organizationId,
        accountId,
        role: "Administrador",
      },
    });
    await recordAudit(tx, {
      organizationId: input.organizationId,
      actorAccountId: null,
      action: "administrator.bootstrapped",
      entityId: membership.id,
      after: { accountId, role: membership.role },
    });
  });
}
