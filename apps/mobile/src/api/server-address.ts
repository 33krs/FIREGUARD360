/** The API's port on a machine that is developing. */
const DEVELOPMENT_PORT = 3000;

/** Scheme, host and port, with nothing else: no user, path or query. */
const ORIGIN =
  /^(https?):\/\/(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::\d{1,5})?\/?$/i;

export interface ServerSettings {
  /** `EXPO_PUBLIC_API_URL`, when the app was given one. */
  configured?: string;
  /** `host:port` of whoever serves the app's code while developing. */
  devServer?: string;
  development: boolean;
}

/** Where the API is, or null when the app cannot tell. */
export function serverAddress({
  configured,
  devServer,
  development,
}: ServerSettings): string | null {
  if (configured) {
    const scheme = ORIGIN.exec(configured)?.[1]?.toLowerCase();
    // Without TLS the password travels in the clear.
    if (scheme !== "https" && !(scheme === "http" && development)) return null;
    return configured.replace(/\/$/, "");
  }
  const host = development && devServer?.split(":")[0];
  return host ? `http://${host}:${DEVELOPMENT_PORT}` : null;
}
