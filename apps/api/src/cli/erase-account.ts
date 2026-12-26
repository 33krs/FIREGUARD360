import { createInterface } from "node:readline/promises";
import { createDatabaseClient } from "../common/database";
import { normalizeEmail } from "../common/email";
import {
  AccountStillBelongs,
  ErasureUnconfirmed,
  NothingToErase,
  eraseAccount,
} from "../modules/organizaciones";
import { errorKind } from "./error-kind";

function fail(message: string): void {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}

/** Only what is safe to print. */
function describe(error: unknown): string {
  if (error instanceof ErasureUnconfirmed) {
    // Running it again cannot show them, if it was committed after all.
    const { accountId, invitationIds } = error.erased;
    const ids = [
      ...(accountId ? [`account ${accountId}`] : []),
      ...(invitationIds.length
        ? [`invitations ${invitationIds.join(", ")}`]
        : []),
    ];
    const keep = ids.length
      ? `, and keep these identifiers: ${ids.join("; ")}`
      : "";
    return `Could not confirm the erasure (${errorKind(error.reason)}). Run the command again to find out${keep}.`;
  }
  if (error instanceof AccountStillBelongs)
    return `${error.message}. Remove its membership first.`;
  if (error instanceof NothingToErase)
    return `${error.message}. Nothing was written.`;
  return `Could not erase it (${errorKind(error)}). Run the command again to find out what is left.`;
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

  const prompt = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  let email: string;
  try {
    // Not validated as an address: whatever was stored must be erasable.
    email = normalizeEmail(await prompt.question("Account email: "));
    if (!email) return fail("Invalid email.");
    process.stdout.write(
      `Erase the account of ${email} and that email wherever it is kept. This cannot be undone.\n`,
    );
    const answer = await prompt.question("Type yes to confirm: ");
    if (answer.trim().toLowerCase() !== "yes")
      return fail("Cancelled. Nothing was written.");
  } catch {
    return fail("Input ended.");
  } finally {
    prompt.close();
  }

  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const { accountId, invitationIds } = await eraseAccount(db, email);
    process.stdout.write(
      accountId
        ? `Account ${accountId} erased.\n`
        : "No account used that email.\n",
    );
    // These find the email again in a restored backup.
    if (invitationIds.length)
      process.stdout.write(
        `Invitations that kept it: ${invitationIds.join(", ")}.\n`,
      );
  } catch (error) {
    fail(describe(error));
  } finally {
    await db.$disconnect().catch(() => {});
  }
}

void main();
