/** What `GET /api/v1/session` answers, as far as the clients read it. */
export interface Account {
  id: string;
  email: string;
}

export interface Organization {
  id: string;
  name: string;
  role: string;
}

export interface SessionAnswer {
  account: Account;
  organizations: Organization[];
}
