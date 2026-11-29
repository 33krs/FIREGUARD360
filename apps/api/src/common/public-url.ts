/** Validate a trusted public base URL before constructing invitation links. */
export function parsePublicUrl(value: string | undefined): string {
  if (!value || value !== value.trim()) {
    throw new Error("Invalid APP_PUBLIC_URL");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid APP_PUBLIC_URL");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("Invalid APP_PUBLIC_URL");
  }
  if (!url.pathname.endsWith("/")) {
    url.pathname += "/";
  }
  return url.href;
}

/** Read the configured public URL without enabling invitation delivery. */
export function readPublicUrl(env: { APP_PUBLIC_URL?: string }): string {
  return parsePublicUrl(env.APP_PUBLIC_URL);
}
