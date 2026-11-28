import { createInterface } from "node:readline/promises";
import { createDatabaseClient } from "../database";
import {
  InvitationConflict,
  InvitationLimitReached,
} from "../invitation-outbox";
import {
  createOrganization,
  inviteFirstAdministrator,
  ProvisioningRejected,
} from "../organization-provisioning";
import { createConfiguredOutboxCipher } from "../outbox-encryption";

function fail(message: string): void {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}

/** Only what is safe to print: never a message that may quote the connection. */
function describe(error: unknown): string {
  if (
    error instanceof ProvisioningRejected ||
    error instanceof InvitationConflict ||
    error instanceof InvitationLimitReached
  )
    return error.message.endsWith(".") ? error.message : `${error.message}.`;
  const { code, name } = error as { code?: unknown; name?: unknown };
  const detail = [name, code].filter(
    (part) => typeof part === "string" && /^[A-Za-z0-9_]+$/.test(part),
  );
  return `Nothing was written: the database could not be used (${detail.join(" ") || "unknown error"}).`;
}

async function main(): Promise<void> {
  if (
    process.argv.length !== 2 ||
    !process.stdin.isTTY ||
    !process.stdout.isTTY
  )
    return fail("An interactive terminal without arguments is required.");
  if (!process.env.DATABASE_URL?.trim())
    return fail("DATABASE_URL is missing.");
  let cipher: ReturnType<typeof createConfiguredOutboxCipher>;
  try {
    cipher = createConfiguredOutboxCipher(process.env);
  } catch {
    return fail("INVITATION_OUTBOX_ENCRYPTION_KEY is missing or invalid.");
  }

  const prompt = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  let organizationId: string;
  let name = "";
  let email: string;
  try {
    organizationId = (
      await prompt.question(
        "Existing organization ID (leave empty to create one): ",
      )
    ).trim();
    if (!organizationId) name = await prompt.question("Organization name: ");
    email = await prompt.question("Administrator email: ");
  } catch {
    return fail("Input ended.");
  } finally {
    prompt.close();
  }

  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    if (organizationId) {
      await inviteFirstAdministrator(db, cipher, { organizationId, email });
      process.stdout.write(
        `Invitation queued for the administrator of organization ${organizationId}.\n`,
      );
    } else {
      const id = await createOrganization(db, cipher, { name, email });
      process.stdout.write(
        `Organization ${id} created; its administrator invitation is queued.\n`,
      );
    }
    process.stdout.write(
      "The API sends it when SMTP is configured. The link is valid for 24 hours.\n",
    );
  } catch (error) {
    fail(describe(error));
  } finally {
    await db.$disconnect().catch(() => {});
  }
}

void main();
