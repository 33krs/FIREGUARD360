export interface Person {
  id: string;
  name: string;
  /**
   * As the API stores it: no dots, a hyphen, an uppercase K. Null once their
   * personal data was erased.
   */
  rut: string | null;
  active: boolean;
  /** The member of the organization this person is, when one is. */
  userId: string | null;
}
