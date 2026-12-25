// The public interface of the organizaciones module.
export { bootstrapAdministrator } from "./aplicacion/bootstrap";
export {
  NotAnInventoryManager,
  assertStillManagesInventory,
} from "./aplicacion/inventory-manager";
export {
  NotAnInspector,
  assertStillRecordsInspections,
} from "./aplicacion/inspection-recorder";
export {
  NotAMaintenanceManager,
  assertStillManagesMaintenance,
} from "./aplicacion/maintenance-manager";
export {
  NotAMovementRecorder,
  assertStillRecordsMovements,
} from "./aplicacion/movement-recorder";
export { NotAnAdministrator } from "./aplicacion/administrator";
export { lockOrganization } from "./aplicacion/organization-lock";
export { readOrganizationName } from "./aplicacion/organization-name";
export { placePaths } from "./dominio/place-path";
export {
  PersonNotFound,
  erasePerson,
  PersonStillHolds,
  PersonStillLinked,
  findPeopleByRut,
  findPerson,
} from "./aplicacion/people";
export {
  PlaceNotFound,
  assertPlaceExists,
  readPlaceTree,
} from "./aplicacion/places";
export {
  InvitationConflict,
  InvitationLimitReached,
} from "./aplicacion/invitation-outbox";
export {
  AccountStillBelongs,
  ErasureUnconfirmed,
  NothingToErase,
  eraseAccount,
} from "./aplicacion/account-erasure";
export {
  CommitUnconfirmed,
  ProvisioningRejected,
  createOrganization,
  invitableEmail,
  inviteFirstAdministrator,
  organizationName,
} from "./aplicacion/organization-provisioning";
export { InvitationAcceptanceModule } from "./http/invitation-acceptance-module";
export { InvitationModule } from "./http/invitation-module";
export { InvitationSenderModule } from "./http/invitation-sender-module";
export { MemberModule } from "./http/member-module";
export { PendingInvitationModule } from "./http/pending-invitation-module";
export { PersonModule } from "./http/person-module";
export { PlaceModule } from "./http/place-module";
export { SessionModule } from "./http/session-module";
export { createConfiguredOutboxCipher } from "./infraestructura/outbox-encryption";
export { createConfiguredSmtpMailer } from "./infraestructura/smtp-mailer";
// The loop that sends invitations also runs the daily alerts job.
export { startSendLoop } from "./aplicacion/invitation-sender";
// What the alerts send their summary with.
export { retryDelayMs } from "./aplicacion/invitation-delivery";
export type { MailMessage, MailSender } from "./infraestructura/smtp-mailer";
