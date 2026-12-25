import type { PrismaClient } from "../../../generated/prisma/client";
import { recordAudit } from "../../auditoria";
import {
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import {
  ERASED_NAME,
  personName,
  personNameKey,
  personRut,
} from "../dominio/person";
import { assertStillAdministrator } from "./administrator";
import { assertStillManagesInventory } from "./inventory-manager";
import { lockOrganization } from "./organization-lock";

/** The text cannot be a name, or it cannot be a RUT. */
export class InvalidPerson extends Error {}

/** The organization has no person with that identifier. */
export class PersonNotFound extends Error {}

/** The personal data of the person was erased, so they cannot change. */
export class PersonErased extends Error {
  constructor() {
    super("That person was erased");
  }
}

/** Assets are still assigned to the person, who is needed to give them back. */
export class PersonStillHolds extends Error {
  constructor() {
    super("That person still holds assets");
  }
}

/** The person is a member, whose account still names them. */
export class PersonStillLinked extends Error {
  constructor() {
    super("That person is linked to a member");
  }
}

/** The identifier given as the member is not one of the organization's. */
export class LinkedMemberNotFound extends Error {}

/** Another person of the organization has that RUT. */
export class PersonRutTaken extends Error {
  constructor() {
    super("A person with that RUT already exists");
  }
}

/** The member already is another person of the registry. */
export class MemberAlreadyLinked extends Error {
  constructor() {
    super("That member is already linked to another person");
  }
}

// Read committed: each check made after the lock must see what the previous
// holder committed. An import holds the lock for several seconds, so waiting
// for it must not run into Prisma's default limits.
const options = { isolationLevel: "ReadCommitted" as const, ...WAIT_LIMITS };

const SELECT = {
  id: true,
  name: true,
  rut: true,
  active: true,
  userId: true,
} as const;

type People = Pick<OrganizationTransaction, "person">;
type Members = Pick<OrganizationTransaction, "person" | "user">;

function validName(raw: string): string {
  const name = personName(raw);
  if (name === null) throw new InvalidPerson();
  return name;
}

function validRut(raw: string): string {
  const rut = personRut(raw);
  if (rut === null) throw new InvalidPerson();
  return rut;
}

/** Call with the organization locked, so no one takes the RUT meanwhile. */
async function assertRutFree(
  tx: People,
  rut: string,
  personId?: string,
): Promise<void> {
  const other = await tx.person.findFirst({
    where: { rut, ...(personId && { id: { not: personId } }) },
    select: { id: true },
  });
  if (other) throw new PersonRutTaken();
}

/**
 * Refuse a member that is not of the organization, or that already is another
 * person. Call with the organization locked.
 */
async function assertCanLink(
  tx: Members,
  organizationId: string,
  userId: string,
  personId?: string,
): Promise<void> {
  const member = await tx.user.findFirst({
    where: { id: userId, organizationId },
    select: { id: true },
  });
  if (!member) throw new LinkedMemberNotFound();
  const linked = await tx.person.findFirst({
    where: { userId, ...(personId && { id: { not: personId } }) },
    select: { id: true },
  });
  if (linked) throw new MemberAlreadyLinked();
}

/**
 * The person of the organization, who is not found in another. Whether they are
 * active is for the caller to look at.
 */
export async function findPerson(
  tx: People,
  organizationId: string,
  personId: string,
) {
  const person = await tx.person.findFirst({
    where: { id: personId, organizationId },
    select: SELECT,
  });
  if (!person) throw new PersonNotFound();
  return person;
}

/**
 * The people of the organization that have one of those RUT, as stored, with
 * whether each is active.
 */
export async function findPeopleByRut(
  tx: People,
  organizationId: string,
  ruts: readonly string[],
) {
  if (ruts.length === 0) return [];
  const people = await tx.person.findMany({
    where: { rut: { in: [...new Set(ruts)] }, organizationId },
    select: { id: true, rut: true, active: true },
  });
  // Found by their RUT, so each has one: an erased person has none.
  return people.map((person) => ({ ...person, rut: person.rut! }));
}

export function listPeople(db: PrismaClient, organizationId: string) {
  return inOrganization(
    db,
    organizationId,
    (tx) =>
      tx.person.findMany({
        select: SELECT,
        orderBy: [{ nameKey: "asc" }, { id: "asc" }],
      }),
    WAIT_LIMITS,
  );
}

interface PersonChange {
  organizationId: string;
  /** Who changes it, taken from their authenticated session. */
  actorAccountId: string;
}

interface PersonCreation extends PersonChange {
  name: string;
  rut: string;
  /** The member this person is; null for someone without an account here. */
  userId: string | null;
}

/** The caller must authorize first; it is checked again once locked. */
export async function createPerson(db: PrismaClient, input: PersonCreation) {
  const { organizationId, actorAccountId, userId } = input;
  const name = validName(input.name);
  const rut = validRut(input.rut);
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesInventory(tx, organizationId, actorAccountId);
      if (userId !== null) await assertCanLink(tx, organizationId, userId);
      await assertRutFree(tx, rut);
      const person = await tx.person.create({
        data: {
          organizationId,
          name,
          nameKey: personNameKey(name),
          rut,
          // Active until someone says otherwise.
          active: true,
          userId,
        },
        select: SELECT,
      });
      // Neither the name nor the RUT: a record cannot be changed, so they could
      // not be anonymized later.
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "person.created",
        entityId: person.id,
        after: { active: true, userId },
      });
      return person;
    },
    options,
  );
}

interface PersonUpdate extends PersonChange {
  personId: string;
  /** Each one left out stays as it is. */
  name?: string;
  rut?: string;
  active?: boolean;
  /** A member to link, or null to unlink. */
  userId?: string | null;
}

/**
 * Change a person. What they already have changes nothing. The caller must
 * authorize first; it is checked again once locked.
 */
export async function updatePerson(db: PrismaClient, input: PersonUpdate) {
  const { organizationId, actorAccountId, personId } = input;
  const renamed = input.name === undefined ? undefined : validName(input.name);
  const rekeyed = input.rut === undefined ? undefined : validRut(input.rut);
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesInventory(tx, organizationId, actorAccountId);
      const current = await findPerson(tx, organizationId, personId);
      // Only an erased person has no RUT.
      if (current.rut === null) throw new PersonErased();
      const next = {
        name: renamed ?? current.name,
        rut: rekeyed ?? current.rut,
        active: input.active ?? current.active,
        userId: input.userId === undefined ? current.userId : input.userId,
      };
      const changed = (["name", "rut", "active", "userId"] as const).filter(
        (field) => next[field] !== current[field],
      );
      if (changed.length === 0) return current;
      if (changed.includes("rut")) await assertRutFree(tx, next.rut!, personId);
      if (changed.includes("userId") && next.userId !== null)
        await assertCanLink(tx, organizationId, next.userId, personId);
      const person = await tx.person.update({
        where: { id: personId },
        data: { ...next, nameKey: personNameKey(next.name) },
        select: SELECT,
      });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "person.updated",
        entityId: personId,
        before: { active: current.active, userId: current.userId },
        after: { active: next.active, userId: next.userId, changed },
      });
      return person;
    },
    options,
  );
}

interface PersonErasure extends PersonChange {
  personId: string;
  /** Whether assets are assigned to them; that is another module's to know. */
  holdsAssets: (tx: OrganizationTransaction) => Promise<boolean>;
}

/**
 * Erase a person's name and RUT, for good; their movements stay. Erasing again
 * changes nothing. The caller must authorize first; it is checked again once
 * locked.
 */
export async function erasePerson(db: PrismaClient, input: PersonErasure) {
  const { organizationId, actorAccountId, personId, holdsAssets } = input;
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      // Movements take the same lock, so nothing is assigned meanwhile.
      await lockOrganization(tx, organizationId);
      await assertStillAdministrator(tx, organizationId, actorAccountId);
      const current = await findPerson(tx, organizationId, personId);
      if (current.rut === null) return current;
      if (current.userId !== null) throw new PersonStillLinked();
      if (await holdsAssets(tx)) throw new PersonStillHolds();
      const person = await tx.person.update({
        where: { id: personId },
        data: {
          name: ERASED_NAME,
          nameKey: personNameKey(ERASED_NAME),
          rut: null,
          active: false,
          erasedAt: new Date(),
        },
        select: SELECT,
      });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "person.erased",
        entityId: personId,
        before: { active: current.active, userId: null },
        after: { active: false, userId: null, changed: ["name", "rut"] },
      });
      return person;
    },
    options,
  );
}

/**
 * Clear the link of the person a member is, if any: the foreign key refuses to
 * remove a member someone is linked to, and the person stays. Call inside the
 * transaction that removes the member.
 */
export async function unlinkMember(
  tx: Pick<OrganizationTransaction, "person" | "auditEvent">,
  organizationId: string,
  actorAccountId: string,
  memberId: string,
): Promise<void> {
  const person = await tx.person.findFirst({
    where: { userId: memberId, organizationId },
    select: SELECT,
  });
  if (!person) return;
  await tx.person.update({
    where: { id: person.id },
    data: { userId: null },
    select: { id: true },
  });
  await recordAudit(tx, {
    organizationId,
    actorAccountId,
    action: "person.updated",
    entityId: person.id,
    before: { active: person.active, userId: memberId },
    after: { active: person.active, userId: null, changed: ["userId"] },
  });
}
