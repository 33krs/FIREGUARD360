import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";

/** Create an explicitly configured client; callers own its lifecycle. */
export function createDatabaseClient(databaseUrl: string): PrismaClient {
  if (!databaseUrl.trim()) {
    throw new Error("DATABASE_URL is required");
  }
  // The adapter reads timestamps as UTC whatever their offset, so the session
  // must use UTC. Passing options hides PGOPTIONS, so keep it first. Options in
  // the URL replace all of this.
  const options = [process.env.PGOPTIONS, "-c TimeZone=UTC"]
    .filter(Boolean)
    .join(" ");
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl, options }),
  });
}
