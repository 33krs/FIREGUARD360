import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { SessionController } from "./session-controller";

/** Loaded with login: without it there are no sessions. */
@Module({
  imports: [LoginModule],
  controllers: [SessionController],
})
export class SessionModule {}
