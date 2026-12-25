// The sheet of what a person holds. Making one changes nothing, so it is not
// audited.
import type { PrismaClient } from "../../../generated/prisma/client";
import { systemClock, type Clock } from "../../../common/clock";
import {
  inOrganization,
  WAIT_LIMITS,
} from "../../../common/organization-scope";
import { calendarDayIn } from "../../mantenciones";
import {
  findPerson,
  PersonNotFound,
  readOrganizationName,
} from "../../organizaciones";
import type { PersonSheetRenderer } from "../../reportes";
import { listHoldings } from "./movements";

/** What the person holds now, as a PDF. The caller must authorize first. */
export async function makePersonSheet(
  db: PrismaClient,
  renderer: PersonSheetRenderer,
  organizationId: string,
  personId: string,
  clock: Clock = systemClock,
): Promise<Buffer> {
  const holdings = await listHoldings(db, organizationId, personId);
  const { organization, person } = await inOrganization(
    db,
    organizationId,
    async (tx) => ({
      organization: await readOrganizationName(tx, organizationId),
      person: await findPerson(tx, organizationId, personId),
    }),
    WAIT_LIMITS,
  );
  // An erased person holds nothing and has no sheet.
  if (person.rut === null) throw new PersonNotFound();
  return renderer.render({
    organization,
    person: { name: person.name, rut: person.rut },
    day: calendarDayIn(clock()),
    assets: holdings.map(({ code, name, since, dueOn }) => ({
      code,
      name,
      since: calendarDayIn(new Date(since)),
      dueOn,
    })),
  });
}
