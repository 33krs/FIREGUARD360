import { isSessionAnswer, type SessionAnswer } from "@fireguard/shared";

/** Long enough for a slow server; no request waits forever. */
const TIMEOUT_MS = 20_000;

/** No usable answer from the API. A null status means no answer at all. */
export class ApiError extends Error {
  status: number | null;
  /** Why the API refused, by the message it gave, when it gave one. */
  reason: string | undefined;
  /** Refused, and kept by the API to be reviewed on the web. */
  kept: boolean;
  /** No JSON came with it: it may not be the API's word, as a network's page. */
  blank = false;

  constructor(status: number | null, reason?: string, kept = false) {
    super(status === null ? "No answer from the API" : `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.reason = reason;
    this.kept = kept;
  }
}

/** The answer when it is what was asked for, otherwise undefined. */
export type Reader<Value> = (body: unknown) => Value | undefined;

export interface Client {
  /** Answers the token to keep. */
  signIn(email: string, password: string): Promise<string>;
  /** Null when the token's session is over. */
  readSession(token: string): Promise<SessionAnswer | null>;
  signOut(token: string): Promise<void>;
  get<Value>(token: string, path: string, read: Reader<Value>): Promise<Value>;
  post<Value>(
    token: string,
    path: string,
    body: object,
    read: Reader<Value>,
  ): Promise<Value>;
}

export interface ClientOptions {
  fetcher?: typeof fetch;
  limitMs?: number;
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

function refusal(status: number, body: unknown) {
  const { message, kept } =
    (body as { message?: unknown; kept?: unknown } | undefined) ?? {};
  const error = new ApiError(
    status,
    typeof message === "string" ? message : undefined,
    kept === true,
  );
  error.blank = body === undefined;
  return error;
}

export function createClient(
  base: string,
  { fetcher = fetch, limitMs = TIMEOUT_MS }: ClientOptions = {},
): Client {
  async function request(path: string, init: RequestInit) {
    // Not `AbortSignal.timeout`, which React Native may lack.
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), limitMs);
    try {
      const response = await fetcher(`${base}/api/v1${path}`, {
        ...init,
        // The token is the only identity: no cookie is kept or sent.
        credentials: "omit",
        signal: limit.signal,
      });
      // A body that is not JSON is an answer without one; a body cut off by the
      // time limit is no answer at all.
      const body: unknown = await response.json().catch((error: unknown) => {
        if (limit.signal.aborted) throw error;
        return undefined;
      });
      return { status: response.status, body };
    } catch {
      throw new ApiError(null);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async signIn(email, password) {
      const { status, body } = await request("/login/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const token = (body as { token?: unknown } | undefined)?.token;
      if (status !== 200 || typeof token !== "string")
        throw new ApiError(status);
      return token;
    },
    async readSession(token) {
      const { status, body } = await request("/session", {
        headers: bearer(token),
      });
      // The API answers 403, not 401, when there is no valid session.
      if (status === 403) return null;
      if (status !== 200 || !isSessionAnswer(body)) throw new ApiError(status);
      return { account: body.account, organizations: body.organizations };
    },
    async get<Value>(token: string, path: string, read: Reader<Value>) {
      const { status, body } = await request(path, { headers: bearer(token) });
      const value = status === 200 ? read(body) : undefined;
      if (value === undefined) throw new ApiError(status);
      return value;
    },
    async post<Value>(
      token: string,
      path: string,
      sent: object,
      read: Reader<Value>,
    ) {
      const { status, body } = await request(path, {
        method: "POST",
        headers: { ...bearer(token), "content-type": "application/json" },
        body: JSON.stringify(sent),
      });
      // 201, or 200 when a retry finds what was already recorded.
      const value = status === 200 || status === 201 ? read(body) : undefined;
      if (value === undefined) throw refusal(status, body);
      return value;
    },
    async signOut(token) {
      const { status } = await request("/logout", {
        method: "POST",
        headers: bearer(token),
      });
      // 403: the session was already over.
      if (status !== 200 && status !== 403) throw new ApiError(status);
    },
  };
}
