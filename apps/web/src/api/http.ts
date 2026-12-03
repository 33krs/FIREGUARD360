/** Long enough for a slow server; no request waits forever. */
const TIMEOUT_MS = 20_000;

/** No usable answer from the API. A null status means no answer at all. */
export class ApiError extends Error {
  status: number | null;
  /** What the API says about its refusal, when it says something. */
  reason: string | undefined;

  constructor(status: number | null, reason?: string) {
    super(status === null ? "No answer from the API" : `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.reason = reason;
  }
}

/**
 * Aborts when either does. `AbortSignal.any` is newer than the oldest browsers
 * the build supports.
 */
function either(first: AbortSignal, second: AbortSignal): AbortSignal {
  const both = new AbortController();
  for (const signal of [first, second]) {
    const abort = () => both.abort(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  }
  return both.signal;
}

/**
 * The web and the API share one origin, so the session cookie goes along.
 * `limitMs` is for what may rightly take longer, such as sending a file.
 */
export async function request(
  path: string,
  init: RequestInit = {},
  limitMs = TIMEOUT_MS,
): Promise<Response> {
  const limit = AbortSignal.timeout(limitMs);
  try {
    return await fetch(path, {
      ...init,
      // The caller may give up sooner.
      signal: init.signal ? either(init.signal, limit) : limit,
    });
  } catch {
    throw new ApiError(null);
  }
}
