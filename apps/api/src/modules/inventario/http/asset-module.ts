import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { AssetController } from "./asset-controller";

/** Loaded with login, like every route inside an organization. */
@Module({
  imports: [LoginModule],
  controllers: [AssetController],
})
export class AssetModule {}
