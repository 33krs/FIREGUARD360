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
import {
  assertTrustedOrigin,
  readJsonObject,
} from "../../../common/json-request";
import { canonicalOrganizationId as canonicalUuid } from "../../../common/organization-scope";
import { NotAnInventoryManager } from "../aplicacion/inventory-manager";
import {
  createPlace,
  InvalidPlaceName,
  listPlaces,
  ParentPlaceNotFound,
  PlaceCycle,
  PlaceNameTaken,
  PlaceNotFound,
  updatePlace,
} from "../aplicacion/places";

interface OrganizationRequest {
  [SESSION_ACCOUNT]?: string;
  [REQUEST_ORGANIZATION]?: string;
}

function refusal(error: unknown): unknown {
  if (error instanceof NotAnInventoryManager) return new ForbiddenException();
  if (error instanceof InvalidPlaceName)
    return new BadRequestException("Invalid request");
  if (error instanceof PlaceNotFound || error instanceof ParentPlaceNotFound)
    return new NotFoundException();
  if (error instanceof PlaceNameTaken || error instanceof PlaceCycle)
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

/** The parent as asked for: null for a root, undefined when left out. */
function parent(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return value;
  const id = canonicalUuid(value);
  if (!id) throw new BadRequestException("Invalid request");
  return id;
}

@Controller("api/v1/organizations/:organizationId/places")
export class PlaceController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** The whole tree, as a flat list in which each place names its parent. */
  @Get()
  @RequirePermission("read")
  async list(@Req() request: OrganizationRequest) {
    const organizationId = request[REQUEST_ORGANIZATION];
    if (!organizationId) throw new ForbiddenException();
    return { places: await listPlaces(this.db, organizationId) };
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
    const { name, parentId } = readJsonObject(contentType, body);
    if (typeof name !== "string")
      throw new BadRequestException("Invalid request");
    const under = parent(parentId) ?? null;
    try {
      return {
        place: await createPlace(this.db, { ...who, name, parentId: under }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }

  /**
   * A new name, another parent or both; what is left out stays. A null parent
   * makes the place a root.
   */
  @Patch(":placeId")
  @HttpCode(200)
  @RequirePermission("inventory:manage")
  async update(
    @Param("placeId") identifier: string,
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const placeId = canonicalUuid(identifier);
    if (!placeId) throw new NotFoundException();
    const { name, parentId } = readJsonObject(contentType, body);
    if (
      (name === undefined && parentId === undefined) ||
      (name !== undefined && typeof name !== "string")
    )
      throw new BadRequestException("Invalid request");
    const under = parent(parentId);
    try {
      return {
        place: await updatePlace(this.db, {
          ...who,
          placeId,
          name,
          parentId: under,
        }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }
}
