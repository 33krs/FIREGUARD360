import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { createPersonSheetRenderer } from "../../reportes";
import {
  HoldingController,
  MovementController,
  PERSON_SHEET_RENDERER,
} from "./movement-controller";

/** Loaded with login, like every route inside an organization. */
@Module({
  imports: [LoginModule],
  controllers: [MovementController, HoldingController],
  providers: [
    {
      provide: PERSON_SHEET_RENDERER,
      useFactory: () => createPersonSheetRenderer(),
    },
  ],
})
export class MovementModule {}
