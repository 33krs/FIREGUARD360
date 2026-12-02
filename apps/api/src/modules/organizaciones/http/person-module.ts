import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { PersonController } from "./person-controller";

/** Loaded with login, like every route inside an organization. */
@Module({
  imports: [LoginModule],
  controllers: [PersonController],
})
export class PersonModule {}
