import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "#components/ui/button";
import { Problem } from "../components/problem.tsx";
import { signOutProblem } from "./messages.ts";
import { signOut } from "./session-store.ts";

export function SignOutButton() {
  const client = useQueryClient();
  const logout = useMutation({ mutationFn: () => signOut(client) });
  return (
    <>
      {logout.error && <Problem message={signOutProblem(logout.error)} />}
      <Button
        variant="outline"
        className="h-10"
        onClick={() => logout.mutate()}
        disabled={logout.isPending}
        focusableWhenDisabled
      >
        {logout.isPending ? "Cerrando sesión…" : "Cerrar sesión"}
      </Button>
    </>
  );
}
