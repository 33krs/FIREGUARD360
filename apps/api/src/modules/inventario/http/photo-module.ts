import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { readObjectStorageSettings } from "../infraestructura/object-storage-settings";
import { createS3PhotoStorage } from "../infraestructura/s3-photo-storage";
import { createSharpImageCleaner } from "../infraestructura/sharp-image-cleaner";
import {
  IMAGE_CLEANER,
  PHOTO_STORAGE,
  PhotoController,
} from "./photo-controller";

/** Loaded only with login and complete object storage settings. */
@Module({
  imports: [LoginModule],
  controllers: [PhotoController],
  providers: [
    {
      provide: PHOTO_STORAGE,
      useFactory: () =>
        createS3PhotoStorage(readObjectStorageSettings(process.env)),
    },
    { provide: IMAGE_CLEANER, useFactory: () => createSharpImageCleaner() },
  ],
})
export class PhotoModule {}
