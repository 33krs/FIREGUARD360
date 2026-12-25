import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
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
  createPerson,
  InvalidPerson,
  LinkedMemberNotFound,
  listPeople,
  MemberAlreadyLinked,
  PersonErased,
  PersonNotFound,
  PersonRutTaken,
  updatePerson,
} from "../aplicacion/people";

interface OrganizationRequest {
  [SESSION_ACCOUNT]?: string;
  [REQUEST_ORGANIZATION]?: string;
}

function refusal(error: unknown): unknown {
  if (error instanceof NotAnInventoryManager) return new ForbiddenException();
  if (error instanceof InvalidPerson)
    return new BadRequestException("Invalid request");
  if (error instanceof PersonNotFound || error instanceof LinkedMemberNotFound)
    return new NotFoundException();
  if (
    error instanceof PersonRutTaken ||
    error instanceof MemberAlreadyLinked ||
    error instanceof PersonErased
  )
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

/** The member as asked for: null for none, undefined when left out. */
function member(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return value;
  const id = canonicalUuid(value);
  if (!id) throw new BadRequestException("Invalid request");
  return id;
}

@Controller("api/v1/organizations/:organizationId/people")
export class PersonController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** Every person of the registry, active or not. */
  @Get()
  @Header("Cache-Control", "no-store")
  @RequirePermission("read")
  async list(@Req() request: OrganizationRequest) {
    const organizationId = request[REQUEST_ORGANIZATION];
    if (!organizationId) throw new ForbiddenException();
    return { people: await listPeople(this.db, organizationId) };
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
    const { name, rut, userId } = readJsonObject(contentType, body);
    if (typeof name !== "string" || typeof rut !== "string")
      throw new BadRequestException("Invalid request");
    const linked = member(userId) ?? null;
    try {
      return {
        person: await createPerson(this.db, {
          ...who,
          name,
          rut,
          userId: linked,
        }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }

  /**
   * What is sent changes and what is left out stays. A null member unlinks the
   * person; a person is never deleted, only made inactive.
   */
  @Patch(":personId")
  @HttpCode(200)
  @RequirePermission("inventory:manage")
  async update(
    @Param("personId") identifier: string,
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const personId = canonicalUuid(identifier);
    if (!personId) throw new NotFoundException();
    const { name, rut, active, userId } = readJsonObject(contentType, body);
    if (
      (name === undefined &&
        rut === undefined &&
        active === undefined &&
        userId === undefined) ||
      (name !== undefined && typeof name !== "string") ||
      (rut !== undefined && typeof rut !== "string") ||
      (active !== undefined && typeof active !== "boolean")
    )
      throw new BadRequestException("Invalid request");
    const linked = member(userId);
    try {
      return {
        person: await updatePerson(this.db, {
          ...who,
          personId,
          name,
          rut,
          active,
          userId: linked,
        }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }
}
