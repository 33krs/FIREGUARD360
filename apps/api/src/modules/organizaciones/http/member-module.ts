import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { MemberController } from "./member-controller";

/** Loaded with login: removing someone must not depend on sending mail. */
@Module({
  imports: [LoginModule],
  controllers: [MemberController],
})
export class MemberModule {}
