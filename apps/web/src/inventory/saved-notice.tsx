import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

/** What was done, said and focused as soon as it appears. */
export function Notice({ message }: { message: string }) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => line.current?.focus(), []);
  return (
    <p
      ref={line}
      role="status"
      tabIndex={-1}
      className="rounded-lg border bg-muted p-3 text-sm"
    >
      {message}
    </p>
  );
}

/** What a form did, said and focused on the screen that follows it. */
export function SavedNotice() {
  const { key, state } = useLocation();
  const notice = (state as { notice?: unknown } | null)?.notice;
  if (typeof notice !== "string") return null;
  // Keyed by the history entry, so each one is said again.
  return <Notice key={key} message={notice} />;
}
