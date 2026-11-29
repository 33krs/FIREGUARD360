import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { PendingInvitationController } from "./pending-invitation-controller";

/** Loaded with login: revoking must work even without the outbox key. */
@Module({
  imports: [LoginModule],
  controllers: [PendingInvitationController],
})
export class PendingInvitationModule {}
