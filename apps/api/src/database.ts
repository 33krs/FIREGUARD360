import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";

/** Create an explicitly configured client; callers own its lifecycle. */
export function createDatabaseClient(databaseUrl: string): PrismaClient {
  if (!databaseUrl.trim()) {
    throw new Error("DATABASE_URL is required");
  }
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
}
