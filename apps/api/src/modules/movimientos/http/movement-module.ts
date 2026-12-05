import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { HoldingController, MovementController } from "./movement-controller";

/** Loaded with login, like every route inside an organization. */
@Module({
  imports: [LoginModule],
  controllers: [MovementController, HoldingController],
})
export class MovementModule {}
