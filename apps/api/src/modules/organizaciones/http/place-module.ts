import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { PlaceController } from "./place-controller";

/** Loaded with login, like every route inside an organization. */
@Module({
  imports: [LoginModule],
  controllers: [PlaceController],
})
export class PlaceModule {}
