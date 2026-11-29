import { Module } from "@nestjs/common";
import { LoginModule } from "../../identidad";
import { CategoryController } from "./category-controller";

/** Loaded with login, like every route inside an organization. */
@Module({
  imports: [LoginModule],
  controllers: [CategoryController],
})
export class CategoryModule {}
