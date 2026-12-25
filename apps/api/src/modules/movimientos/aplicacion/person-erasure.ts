// Erasing a person's data belongs to the registry; whether they still hold
// something is what movements know.
import type { PrismaClient } from "../../../generated/prisma/client";
import { erasePerson } from "../../organizaciones";

/** The caller must authorize first. */
export function eraseHolder(
  db: PrismaClient,
  input: {
    organizationId: string;
    personId: string;
    /** Who erases, taken from their authenticated session. */
    actorAccountId: string;
  },
) {
  const { personId } = input;
  return erasePerson(db, {
    ...input,
    holdsAssets: async (tx) =>
      (await tx.assignment.findFirst({
        where: { personId, closedById: null },
        select: { id: true },
      })) !== null,
  });
}
