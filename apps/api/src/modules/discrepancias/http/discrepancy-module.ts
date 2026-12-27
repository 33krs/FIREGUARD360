import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { DiscrepancyController } from "./discrepancy-controller";

/** Loaded with login, like every route inside an organization. */
@Module({
  imports: [LoginModule],
  controllers: [DiscrepancyController],
})
export class DiscrepancyModule {}
