import { openDatabaseAsync } from "expo-sqlite";
import type { CopyDatabase } from "./copy.ts";

/** The copy's database, in the app's own folder on the phone. */
export const openCopyDatabase = (): Promise<CopyDatabase> =>
  openDatabaseAsync("fireguard.db");
