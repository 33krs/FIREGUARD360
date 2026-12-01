import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type SubmitEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { Problem } from "../components/problem.tsx";
import { Screen } from "../components/screen.tsx";
import { loginProblem } from "./messages.ts";
import { sessionQuery, signIn } from "./session-store.ts";
import { readWayBack } from "./way-back.ts";

export function LoginPage() {
  const client = useQueryClient();
  const navigate = useNavigate();
  // A scanned code that asked to sign in is where this leads back to.
  const wayBack = readWayBack(useLocation().state);
  const destination = wayBack?.back ?? "/organizaciones";
  const carried = { replace: true, state: wayBack };
  // The form is shown whatever this says, and a failure to ask is reported
  // when the form is sent.
  const { data: session } = useQuery(sessionQuery);
  const [incomplete, setIncomplete] = useState(false);
  const login = useMutation({
    mutationFn: (credentials: { email: string; password: string }) =>
      signIn(client, credentials),
    onSuccess: () => navigate(destination, carried),
    // A failed attempt is not kept either, once nothing shows it.
    gcTime: 0,
  });

  if (session?.status === "signed-in")
    return <Navigate to={destination} {...carried} />;

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (login.isPending) return;
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email"));
    const password = String(fields.get("password"));
    const missing = !email.trim() || !password;
    setIncomplete(missing);
    if (missing) login.reset();
    else login.mutate({ email, password });
  }

  const problem = incomplete
    ? "Escriba su correo y su contraseña."
    : login.error && loginProblem(login.error);
  const described = problem ? "login-problem" : undefined;

  return (
    <Screen title="Ingresar a FireGuard360">
      {session?.ended && !problem && (
        <Problem message="Su sesión terminó. Ingrese nuevamente." />
      )}
      <form className="flex flex-col gap-4" noValidate onSubmit={submit}>
        <div className="flex flex-col gap-2">
          <Label htmlFor="email">Correo electrónico</Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            autoCapitalize="none"
            required
            aria-describedby={described}
            className="h-10"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="password">Contraseña</Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            aria-describedby={described}
            className="h-10"
          />
        </div>
        {problem && <Problem id="login-problem" message={problem} />}
        {/* Stays focusable while sending, so the keyboard keeps its place. */}
        <Button
          type="submit"
          className="h-10"
          disabled={login.isPending}
          focusableWhenDisabled
        >
          {login.isPending ? "Ingresando…" : "Ingresar"}
        </Button>
      </form>
    </Screen>
  );
}
