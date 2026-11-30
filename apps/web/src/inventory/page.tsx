import type { ReactNode } from "react";
import { Link } from "react-router";
import { Problem } from "../components/problem.tsx";

/** The title of a screen of the inventory, with what can be done from it. */
export function PageHeading({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-xl font-semibold wrap-anywhere">{title}</h1>
      {children}
    </div>
  );
}

export function BackLink({ to, children }: { to: string; children: string }) {
  return (
    <Link
      to={to}
      className="inline-flex min-h-10 items-center self-start underline underline-offset-4"
    >
      {children}
    </Link>
  );
}

/** Instead of a screen that cannot be shown, with the way back. */
export function Unavailable({
  title,
  message,
  to,
  back,
}: {
  title: string;
  message: string;
  to: string;
  back: string;
}) {
  return (
    <>
      <PageHeading title={title} />
      <Problem message={message} />
      <BackLink to={to}>{back}</BackLink>
    </>
  );
}
