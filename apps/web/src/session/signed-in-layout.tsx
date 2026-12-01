import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Navigate, Outlet, useLocation, useOutletContext } from "react-router";
import { Button } from "#components/ui/button";
import { Problem } from "../components/problem.tsx";
import { Screen } from "../components/screen.tsx";
import { serverProblem } from "./messages.ts";
import { SESSION_KEY, sessionQuery } from "./session-store.ts";
import { accountId, type SignedIn } from "./session.ts";
import { wayBackFrom } from "./way-back.ts";

const OTHER_ACCOUNT =
  "Este navegador ahora usa la sesión de otra cuenta. Revise si sus últimos cambios quedaron guardados.";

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

  // Whoever is at this window is told when what it shows becomes another
  // account's: what was typed on it is gone, and a save already on its way may
  // or may not have been made. The warning stays on that screen.
  const account = accountId(session.data);
  const [shown, setShown] = useState<{
    account: string | null;
    warnedAt?: string;
  }>({ account });
  if (account && account !== shown.account)
    setShown({ account, warnedAt: shown.account ? pathname : undefined });
  else if (shown.warnedAt && shown.warnedAt !== pathname)
    setShown({ account: shown.account });

  if (session.data?.status === "signed-out")
    return (
      <Navigate
        to="/ingresar"
        replace
        state={wayBackFrom(pathname, shown.account)}
      />
    );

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
      {shown.warnedAt && (
        <div className="mx-auto w-full max-w-3xl p-4 pb-0">
          <Problem message={OTHER_ACCOUNT} />
        </div>
      )}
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
