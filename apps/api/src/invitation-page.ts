// The page behind the link in the invitation email. It is kept here because the
// build only compiles TypeScript. The script must avoid backticks and "${".

export const INVITATION_PAGE = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Aceptar invitación a FireGuard360</title>
<link rel="stylesheet" href="invitacion.css">
</head>
<body>
<main>
<h1>Aceptar invitación a FireGuard360</h1>
<noscript><p>Active JavaScript para aceptar la invitación.</p></noscript>
<form id="form" method="post" novalidate hidden>
<fieldset>
<legend>¿Ya tiene una cuenta?</legend>
<label><input type="radio" name="mode" value="new" checked> Crear mi cuenta</label>
<label><input type="radio" name="mode" value="existing"> Ya tengo cuenta</label>
</fieldset>
<div id="email-row" hidden>
<label for="email">Correo al que llegó la invitación</label>
<input id="email" type="email" autocomplete="username">
</div>
<div>
<label for="password">Contraseña</label>
<input id="password" type="password" autocomplete="new-password">
</div>
<div id="repeat-row">
<label for="repeat">Repetir contraseña</label>
<input id="repeat" type="password" autocomplete="new-password">
<p class="hint">De 8 a 128 caracteres. Guárdela: todavía no se puede recuperar.</p>
</div>
<button type="submit">Aceptar invitación</button>
</form>
<p id="message" role="status"></p>
</main>
<script src="invitacion.js"></script>
</body>
</html>
`;

export const INVITATION_STYLE = `:root {
  color-scheme: light dark;
  font-family: system-ui, sans-serif;
  line-height: 1.5;
}
body { margin: 0; padding: 1.5rem; }
main { max-width: 26rem; margin: 0 auto; }
h1 { font-size: 1.4rem; }
form, fieldset { display: grid; gap: 1rem; }
fieldset { gap: 0.25rem; }
input[type="email"], input[type="password"] {
  display: block;
  box-sizing: border-box;
  width: 100%;
  padding: 0.5rem;
  font: inherit;
}
button { padding: 0.6rem; font: inherit; }
.hint { margin: 0.5rem 0 0; font-size: 0.9rem; }
[hidden] { display: none !important; }
`;

export const INVITATION_SCRIPT = String.raw`"use strict";
(() => {
  const element = (id) => document.getElementById(id);
  const form = element("form");
  const message = element("message");
  const email = element("email");
  const password = element("password");
  const repeat = element("repeat");
  const button = form.querySelector("button");
  const say = (text) => {
    message.textContent = text;
  };
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  // Keep the token out of the address bar.
  history.replaceState(null, "", location.pathname + location.search);
  // Opening the link again in this tab only changes the fragment.
  addEventListener("hashchange", () => location.reload());
  if (!token) {
    say("El enlace no es válido. Ábralo de nuevo desde el correo.");
    return;
  }

  const FAILED =
    "No se pudo aceptar la invitación. El enlace puede haber vencido o ya haberse usado.";
  const WAIT = "Demasiados intentos. Espere unos minutos e inténtelo de nuevo.";
  const UNEXPECTED = "Ocurrió un error. Inténtelo de nuevo más tarde.";
  const existing = () => form.elements.mode.value === "existing";
  const showMode = () => {
    element("email-row").hidden = !existing();
    element("repeat-row").hidden = existing();
    password.autocomplete = existing() ? "current-password" : "new-password";
    say("");
  };

  // Addresses are relative, so the page also works under a path prefix.
  const send = (route, body) =>
    fetch("api/v1/" + route, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const finish = () => {
    form.reset();
    form.hidden = true;
    say("Listo: la invitación quedó aceptada. Ya puede cerrar esta página.");
  };

  async function createAccount() {
    const response = await send("invitations/accept-new", {
      token,
      password: password.value,
    });
    if (response.ok) return finish();
    if (response.status === 429) return say(WAIT);
    if (response.status !== 400) return say(UNEXPECTED);
    say(FAILED + " Si ya tiene una cuenta, elija «Ya tengo cuenta».");
  }

  async function useAccount() {
    const login = await send("login", {
      email: email.value.trim(),
      password: password.value,
    });
    if (login.status === 401)
      return say("El correo o la contraseña no son correctos.");
    if (login.status === 429) return say(WAIT);
    if (!login.ok) return say(UNEXPECTED);
    let response;
    try {
      response = await send("invitations/accept", { token });
    } finally {
      // There is nothing else to use the session for yet: end it before
      // reporting the result.
      await send("logout", {}).catch(() => {});
    }
    if (response.ok) return finish();
    if (response.status !== 400) return say(UNEXPECTED);
    say(FAILED + " También puede ser para otro correo, o que usted ya sea miembro.");
  }

  form.addEventListener("change", (event) => {
    if (event.target.name === "mode") showMode();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (existing()) {
      if (!email.value.trim() || !password.value)
        return say("Escriba su correo y su contraseña.");
    } else {
      // Count characters as the server does.
      const length = Array.from(password.value).length;
      if (length < 8 || length > 128)
        return say("La contraseña debe tener de 8 a 128 caracteres.");
      if (password.value !== repeat.value)
        return say("Las contraseñas no coinciden.");
    }
    // One request at a time.
    button.disabled = true;
    say("Enviando…");
    try {
      await (existing() ? useAccount() : createAccount());
    } catch {
      say("No se pudo conectar. Revise su conexión e inténtelo de nuevo.");
    } finally {
      button.disabled = false;
    }
  });
  showMode();
  form.hidden = false;
})();
`;
