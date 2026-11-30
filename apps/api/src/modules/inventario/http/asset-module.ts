import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { AssetController } from "./asset-controller";
import { QrController } from "./qr-controller";

/**
 * Loaded with login, like every route inside an organization; the lookup of a
 * scanned QR needs a session too.
 */
@Module({
  imports: [LoginModule],
  controllers: [AssetController, QrController],
})
export class AssetModule {}
