import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { createWorkbooks } from "../infraestructura/process-workbooks";
import { ImportController, WORKBOOKS } from "./import-controller";

@Module({
  imports: [LoginModule],
  controllers: [ImportController],
  providers: [{ provide: WORKBOOKS, useFactory: () => createWorkbooks() }],
})
export class ImportModule {}
