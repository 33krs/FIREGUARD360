import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

/** What a form did, said and focused on the screen that follows it. */
export function SavedNotice() {
  const { key, state } = useLocation();
  const notice = (state as { notice?: unknown } | null)?.notice;
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => line.current?.focus(), [key]);
  if (typeof notice !== "string") return null;
  return (
    <p
      ref={line}
      role="status"
      tabIndex={-1}
      className="rounded-lg border bg-muted p-3 text-sm"
    >
      {notice}
    </p>
  );
}
