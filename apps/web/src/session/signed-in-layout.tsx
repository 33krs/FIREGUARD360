import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Navigate, Outlet, useLocation, useOutletContext } from "react-router";
import { Button } from "#components/ui/button";
import { Problem } from "../components/problem.tsx";
import { Screen } from "../components/screen.tsx";
import { serverProblem } from "./messages.ts";
import { SESSION_KEY, sessionQuery } from "./session-store.ts";
import type { SignedIn } from "./session.ts";

/** For the screens inside `SignedInLayout`. */
export const useSignedIn = () => useOutletContext<SignedIn>();

/** What stands between the visitor and the screens that need a session. */
export function SignedInLayout() {
  const client = useQueryClient();
  const { pathname } = useLocation();
  const session = useQuery(sessionQuery);

  // The server can end a session at any time: ask again on every screen.
  useEffect(() => {
    void client.invalidateQueries(
      { queryKey: SESSION_KEY },
      { cancelRefetch: false },
    );
  }, [client, pathname]);

  if (session.data?.status === "signed-out")
    return <Navigate to="/ingresar" replace />;

  const retry = (
    <Button
      className="h-10"
      onClick={() => void session.refetch()}
      disabled={session.isFetching}
      focusableWhenDisabled
    >
      Reintentar
    </Button>
  );

  if (!session.data)
    return (
      <Screen title="FireGuard360">
        {session.isError ? (
          <>
            <Problem message={serverProblem(session.error)} />
            {retry}
          </>
        ) : (
          <p role="status">Cargando…</p>
        )}
      </Screen>
    );

  return (
    <>
      {session.isError && (
        <div className="mx-auto flex w-full max-w-sm flex-col gap-2 p-4 pb-0">
          <Problem
            message={`No se pudo comprobar su sesión. ${serverProblem(session.error)}`}
          />
          {retry}
        </div>
      )}
      {/* A screen never carries what it had over to another account. */}
      <Outlet key={session.data.account.id} context={session.data} />
    </>
  );
}
