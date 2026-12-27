import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import {
  createAssetHistoryRenderer,
  createPersonSheetRenderer,
} from "../../reportes";
import {
  ASSET_HISTORY_RENDERER,
  DocumentController,
  PERSON_SHEET_RENDERER,
} from "./document-controller";
import {
  ErasureController,
  HoldingController,
  MovementController,
  OfflineController,
} from "./movement-controller";

/** Loaded with login, like every route inside an organization. */
@Module({
  imports: [LoginModule],
  controllers: [
    MovementController,
    HoldingController,
    OfflineController,
    ErasureController,
    DocumentController,
  ],
  providers: [
    {
      provide: PERSON_SHEET_RENDERER,
      useFactory: () => createPersonSheetRenderer(),
    },
    {
      provide: ASSET_HISTORY_RENDERER,
      useFactory: () => createAssetHistoryRenderer(),
    },
  ],
})
export class MovementModule {}
