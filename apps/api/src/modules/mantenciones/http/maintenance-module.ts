import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { DueController } from "./due-controller";
import { OrderController } from "./order-controller";
import { PlanController } from "./plan-controller";

/** Loaded with login, like every route inside an organization. */
@Module({
  imports: [LoginModule],
  controllers: [PlanController, OrderController, DueController],
})
export class MaintenanceModule {}
