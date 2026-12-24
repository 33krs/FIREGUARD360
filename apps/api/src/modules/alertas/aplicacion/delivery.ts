import type { PrismaClient } from "../../../generated/prisma/client";
import {
  enterOrganization,
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import {
  retryDelayMs,
  type MailMessage,
  type MailSender,
} from "../../organizaciones";
import type { AlertLine } from "./message";

/** What the summary email of one recipient is written from. */
export interface AlertSummary {
  to: string;
  organizationName: string;
  day: string;
  alerts: AlertLine[];
}

/** Identifies a failed send without naming the recipient. */
export interface AlertEmailFailure {
  emailId: string;
  reason: string;
}

const OPTIONS = { isolationLevel: "ReadCommitted" } as const;

/**
 * Take one due email and mark it as being sent. The database function is the
 * only read across organizations: it says which one to enter to read the rest.
 * One transaction, so a failed read leaves the email unclaimed.
 */
function claimDueAlertEmail(db: PrismaClient) {
  return db.$transaction(async (tx) => {
    const [claim] = await tx.$queryRaw<
      { id: string; organizationId: string; claimedAt: Date }[]
    >`SELECT * FROM claim_due_alert_email()`;
    if (!claim) return null;
    const { id, organizationId } = claim;
    await enterOrganization(tx, organizationId);
    // A member without an account has no address: the send fails and waits.
    const [row] = await tx.$queryRaw<
      {
        to: string | null;
        attempts: number;
        day: string;
        organizationName: string;
      }[]
    >`
      SELECT a."emailCanonical" AS "to", e."attempts",
        to_char(e."day", 'YYYY-MM-DD') AS "day", o."name" AS "organizationName"
      FROM "AlertEmail" e
      JOIN "User" u ON u."id" = e."userId"
      LEFT JOIN "Account" a ON a."id" = u."accountId"
      JOIN "Organization" o ON o."id" = e."organizationId"
      WHERE e."id" = ${id}::uuid
    `;
    if (!row) throw new Error("Claimed alert email not found");
    const alerts = await tx.$queryRaw<AlertLine[]>`
      SELECT al."kind", al."stage", s."code", s."name",
        to_char(al."referenceOn", 'YYYY-MM-DD') AS "referenceOn",
        p."name" AS "planName"
      FROM "Alert" al
      JOIN "Asset" s ON s."id" = al."assetId"
      LEFT JOIN "MaintenancePlan" p
        ON al."kind" = 'MANTENCION' AND p."id" = al."subjectId"
      WHERE al."organizationId" = ${organizationId}::uuid
        AND al."raisedOn" = ${row.day}::date
    `;
    return { ...row, ...claim, to: row.to ?? "", alerts };
  }, OPTIONS);
}

/** Send one due summary. False when none is due. */
export async function deliverAlertEmail(
  db: PrismaClient,
  mailer: MailSender,
  buildMessage: (summary: AlertSummary) => MailMessage,
  onFailure: (failure: AlertEmailFailure) => void,
): Promise<boolean> {
  const claimed = await claimDueAlertEmail(db);
  if (!claimed) return false;
  const { id, organizationId, claimedAt, attempts, ...summary } = claimed;
  // Written inside the email's organization. It waits for a busy database: an
  // unrecorded send goes out again.
  const record = (
    work: (emails: OrganizationTransaction["alertEmail"]) => Promise<unknown>,
  ) =>
    inOrganization(db, organizationId, (tx) => work(tx.alertEmail), {
      ...OPTIONS,
      ...WAIT_LIMITS,
    });
  try {
    await mailer.send(buildMessage(summary));
  } catch (error) {
    const reason = (error as { reason?: unknown } | undefined)?.reason;
    onFailure({
      emailId: id,
      reason: typeof reason === "string" ? reason : "sending failed",
    });
    const retryAt = new Date(claimedAt.getTime() + retryDelayMs(attempts));
    // Only while the claim is still this one: a slow send may have been retried.
    await record((emails) =>
      emails.updateMany({
        where: { id, claimedAt, sentAt: null },
        data: {
          claimedAt: null,
          attempts: { increment: 1 },
          nextAttemptAt: retryAt,
        },
      }),
    );
    return true;
  }
  await record((emails) =>
    emails.updateMany({
      where: { id },
      data: { attempts: { increment: 1 }, sentAt: claimedAt, claimedAt: null },
    }),
  );
  return true;
}
