import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { createWorkbooks } from "../infraestructura/process-workbooks";
import { ExportController } from "./export-controller";
import { WORKBOOKS } from "./import-controller";

@Module({
  imports: [LoginModule],
  controllers: [ExportController],
  providers: [{ provide: WORKBOOKS, useFactory: () => createWorkbooks() }],
})
export class ExportModule {}
