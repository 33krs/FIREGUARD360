import { Module } from "@nestjs/common";
import { InvitationAcceptanceController } from "./invitation-acceptance-controller";
import { InvitationPageController } from "./invitation-page-controller";
import { LoginModule } from "../../identidad";

/** Loaded with login. Accepting needs no outbox key, unlike issuing. */
@Module({
  imports: [LoginModule],
  controllers: [InvitationAcceptanceController, InvitationPageController],
})
export class InvitationAcceptanceModule {}
