import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import {
  REQUEST_ORGANIZATION,
  RequirePermission,
  SESSION_ACCOUNT,
} from "../../identidad";
import { NotAnInventoryManager } from "../../organizaciones";
import {
  assertTrustedOrigin,
  readJsonObject,
} from "../../../common/json-request";
import { canonicalOrganizationId as canonicalUuid } from "../../../common/organization-scope";
import {
  CategoryGroupInUse,
  CategoryNameTaken,
  CategoryNotFound,
  createCategory,
  InvalidCategoryName,
  listCategories,
  updateCategory,
} from "../aplicacion/categories";
import { isAssetGroup } from "../dominio/category";

interface OrganizationRequest {
  [SESSION_ACCOUNT]?: string;
  [REQUEST_ORGANIZATION]?: string;
}

function refusal(error: unknown): unknown {
  if (error instanceof NotAnInventoryManager) return new ForbiddenException();
  if (error instanceof InvalidCategoryName)
    return new BadRequestException("Invalid request");
  if (error instanceof CategoryNotFound) return new NotFoundException();
  if (error instanceof CategoryNameTaken || error instanceof CategoryGroupInUse)
    return new ConflictException(error.message);
  return error;
}

/** Both come from the guard, never from the request body or raw parameters. */
function changer(request: OrganizationRequest) {
  const organizationId = request[REQUEST_ORGANIZATION];
  const actorAccountId = request[SESSION_ACCOUNT];
  if (!organizationId || !actorAccountId) throw new ForbiddenException();
  return { organizationId, actorAccountId };
}

@Controller("api/v1/organizations/:organizationId/categories")
export class CategoryController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  @Get()
  @RequirePermission("read")
  async list(@Req() request: OrganizationRequest) {
    const organizationId = request[REQUEST_ORGANIZATION];
    if (!organizationId) throw new ForbiddenException();
    return { categories: await listCategories(this.db, organizationId) };
  }

  @Post()
  @RequirePermission("inventory:manage")
  async create(
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const { group, name } = readJsonObject(contentType, body);
    if (!isAssetGroup(group) || typeof name !== "string")
      throw new BadRequestException("Invalid request");
    try {
      return {
        category: await createCategory(this.db, { ...who, group, name }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }

  /** A new name, another group or both; what is left out stays. */
  @Patch(":categoryId")
  @HttpCode(200)
  @RequirePermission("inventory:manage")
  async update(
    @Param("categoryId") identifier: string,
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const categoryId = canonicalUuid(identifier);
    if (!categoryId) throw new NotFoundException();
    const { group, name } = readJsonObject(contentType, body);
    if (
      (group === undefined && name === undefined) ||
      (group !== undefined && !isAssetGroup(group)) ||
      (name !== undefined && typeof name !== "string")
    )
      throw new BadRequestException("Invalid request");
    try {
      return {
        category: await updateCategory(this.db, {
          ...who,
          categoryId,
          group,
          name,
        }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }
}
