import type { ReactNode } from "react";
import { Card, CardContent, CardHeader } from "#components/ui/card";

/** The frame of every screen: one card, readable from a phone up. */
export function Screen({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-sm flex-col justify-center p-4">
      <Card>
        <CardHeader>
          <h1 className="text-lg font-semibold wrap-anywhere">{title}</h1>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">{children}</CardContent>
      </Card>
    </main>
  );
}
