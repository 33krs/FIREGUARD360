import { createInterface } from "node:readline/promises";
import { StringDecoder } from "node:string_decoder";
import { bootstrapAdministrator } from "../modules/organizaciones";
import { createDatabaseClient } from "../common/database";

async function readPassword(): Promise<string> {
  const input = process.stdin;
  const wasRaw = input.isRaw;
  const decoder = new StringDecoder("utf8");
  let password = "";
  process.stdout.write(
    "Account password (current password for an existing account): ",
  );
  return new Promise((resolve, reject) => {
    const finish = (error?: Error) => {
      input.off("data", onData);
      input.off("end", onEnd);
      input.off("error", onError);
      process.off("SIGTERM", onSignal);
      input.setRawMode(Boolean(wasRaw));
      input.pause();
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(password);
    };
    const onEnd = () => finish(new Error("Input ended"));
    const onError = () => finish(new Error("Input failed"));
    const onSignal = () => finish(new Error("Interrupted"));
    const onData = (chunk: Buffer) => {
      for (const char of decoder.write(chunk)) {
        if (char === "\r" || char === "\n") return finish();
        if (char === "\u0003" || char === "\u0004" || char === "\u001b")
          return finish(new Error("Interrupted"));
        if (char === "\u007f" || char === "\b")
          password = Array.from(password).slice(0, -1).join("");
        else if (char >= " " && password.length < 4096) password += char;
        else return finish(new Error("Invalid input"));
      }
    };
    try {
      input.setRawMode(true);
      input.on("data", onData);
      input.once("end", onEnd);
      input.once("error", onError);
      process.once("SIGTERM", onSignal);
      input.resume();
    } catch {
      finish(new Error("Terminal unavailable"));
    }
  });
}

async function main(): Promise<void> {
  if (
    process.argv.length !== 2 ||
    !process.stdin.isTTY ||
    !process.stdout.isTTY
  ) {
    process.stderr.write(
      "An interactive terminal without arguments is required.\n",
    );
    process.exitCode = 1;
    return;
  }
  if (!process.env.DATABASE_URL?.trim()) {
    process.stderr.write("Bootstrap failed.\n");
    process.exitCode = 1;
    return;
  }
  const prompt = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  let organizationId: string;
  let email: string;
  try {
    organizationId = await prompt.question("Organization ID: ");
    email = await prompt.question("Email: ");
  } catch {
    process.stderr.write("Bootstrap failed.\n");
    process.exitCode = 1;
    return;
  } finally {
    prompt.close();
  }
  let db: ReturnType<typeof createDatabaseClient> | undefined;
  try {
    const password = await readPassword();
    db = createDatabaseClient(process.env.DATABASE_URL);
    await bootstrapAdministrator(db, { organizationId, email, password });
  } catch {
    process.stderr.write("Bootstrap failed.\n");
    process.exitCode = 1;
  } finally {
    if (db) {
      try {
        await db.$disconnect();
      } catch {
        process.stderr.write("Bootstrap failed.\n");
        process.exitCode = 1;
      }
    }
  }
  if (!process.exitCode) process.stdout.write("Administrator provisioned.\n");
}

void main();
