import { hasStrings, isRecord, listIn } from "../../api/answers.ts";
import { roleLabel } from "../../organizations/organizations.ts";

export interface Member {
  id: string;
  /** None while the member has no account. */
  email: string | null;
  role: string;
}

const isMember = (value: unknown): value is Member =>
  isRecord(value) &&
  hasStrings(value, "id", "role") &&
  (value.email === null || typeof value.email === "string");

export const readMembers = (body: unknown) => listIn(body, "members", isMember);

export const memberLabel = ({ email, role }: Member) =>
  `${email ?? "Sin cuenta"} (${roleLabel(role)})`;
