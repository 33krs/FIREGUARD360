import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { readPublicUrl } from "../../../common/public-url";
import { createLabelRenderer } from "../infraestructura/worker-label-renderer";
import {
  LABEL_RENDERER,
  LabelController,
  PUBLIC_ADDRESS,
} from "./label-controller";

/** Loaded with login, which already requires the public address. */
@Module({
  imports: [LoginModule],
  controllers: [LabelController],
  providers: [
    { provide: LABEL_RENDERER, useFactory: () => createLabelRenderer() },
    { provide: PUBLIC_ADDRESS, useFactory: () => readPublicUrl(process.env) },
  ],
})
export class LabelModule {}
