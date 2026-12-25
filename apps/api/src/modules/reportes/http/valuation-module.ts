import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { ValuationController } from "./valuation-controller";

/** Loaded with login, like every route inside an organization. */
@Module({ imports: [LoginModule], controllers: [ValuationController] })
export class ValuationModule {}
