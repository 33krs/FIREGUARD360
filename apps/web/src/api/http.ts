/** Long enough for a slow server; no request waits forever. */
const TIMEOUT_MS = 20_000;

/** No usable answer from the API. A null status means no answer at all. */
export class ApiError extends Error {
  status: number | null;

  constructor(status: number | null) {
    super(status === null ? "No answer from the API" : `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
  }
}

/** The web and the API share one origin, so the session cookie goes along. */
export async function request(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  try {
    return await fetch(path, {
      ...init,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ApiError(null);
  }
}
