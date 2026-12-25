/** What the sheet of a person says. Days are `YYYY-MM-DD`. */
export interface PersonSheet {
  organization: string;
  /** The RUT as stored, such as `12345678-5`. */
  person: { name: string; rut: string };
  /** The day it is made. */
  day: string;
  /** What they hold, in the order it is listed. */
  assets: readonly {
    code: string;
    name: string;
    since: string;
    dueOn: string | null;
  }[];
}
