import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { AlertsController } from "./alerts-controller";

/** The inbox. Loaded with login, like every route inside an organization. */
@Module({ imports: [LoginModule], controllers: [AlertsController] })
export class AlertsModule {}
