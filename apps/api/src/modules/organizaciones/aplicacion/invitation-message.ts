import type { UserRole } from "../../../generated/prisma/client";
import type { DueInvitation } from "./invitation-delivery";
import type { MailMessage } from "../infraestructura/smtp-mailer";

const ROLE_NAMES: Record<UserRole, string> = {
  Administrador: "Administrador",
  Consulta: "Consulta",
  Operador: "Operador",
  EncargadoMaterial: "Encargado de material",
};

/** The invitation email, in Spanish. */
export function buildInvitationMessage(
  publicUrl: string,
  invitation: DueInvitation,
): MailMessage {
  // A fragment is not sent to servers, which keeps the token out of their logs.
  const page = new URL("invitacion", publicUrl).href;
  const link = `${page}#token=${invitation.token}`;
  const expires = new Intl.DateTimeFormat("es", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(invitation.expiresAt);
  const { organizationName } = invitation;
  return {
    to: invitation.email,
    subject: `Invitación a ${organizationName} en FireGuard360`,
    text: [
      `Se le ha invitado a unirse a ${organizationName} en FireGuard360 con el rol ${ROLE_NAMES[invitation.role]}.`,
      "",
      "Para aceptar la invitación, abra este enlace:",
      link,
      "",
      `El enlace vence el ${expires} (UTC) y sirve una sola vez.`,
      "",
      "Si no esperaba esta invitación, puede ignorar este mensaje.",
    ].join("\n"),
  };
}
