import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { RequirePermission } from "../../identidad";
import {
  assertTrustedOrigin,
  readJsonObject,
} from "../../../common/json-request";
import {
  cancelOrder,
  completeOrder,
  createOrder,
  listOrders,
  readOrder,
} from "../aplicacion/orders";
import {
  changer,
  identifier,
  organization,
  refusal,
  type OrganizationRequest,
} from "./refusals";

@Controller("api/v1/organizations/:organizationId/maintenance/orders")
export class OrderController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /**
   * A page, newest first: `status` (`open`, `done` or `cancelled`), `assetId`,
   * `planId` and `cursor`.
   */
  @Get()
  @RequirePermission("read")
  @Header("Cache-Control", "no-store")
  async list(
    @Req() request: OrganizationRequest,
    @Query() query: Record<string, unknown>,
  ) {
    const organizationId = organization(request);
    try {
      return await listOrders(this.db, organizationId, query);
    } catch (error) {
      throw refusal(error);
    }
  }

  @Get(":orderId")
  @RequirePermission("read")
  @Header("Cache-Control", "no-store")
  async read(
    @Param("orderId") orderIdentifier: string,
    @Req() request: OrganizationRequest,
  ) {
    const organizationId = organization(request);
    const orderId = identifier(orderIdentifier);
    try {
      return { order: await readOrder(this.db, organizationId, orderId) };
    } catch (error) {
      throw refusal(error);
    }
  }

  /**
   * Open an order: preventive, with `planId`, or corrective, with `reason`, for
   * `assetId`. With `doneOn`, a day that has come, it is recorded as already
   * carried out.
   */
  @Post()
  @RequirePermission("maintenance:manage")
  async create(
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const fields = readJsonObject(contentType, body);
    try {
      return { order: await createOrder(this.db, { ...who, fields }) };
    } catch (error) {
      throw refusal(error);
    }
  }

  /** Carried out on `doneOn`, a day that has come, or today. */
  @Post(":orderId/complete")
  @HttpCode(200)
  @RequirePermission("maintenance:manage")
  async complete(
    @Param("orderId") orderIdentifier: string,
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const orderId = identifier(orderIdentifier);
    const fields = readJsonObject(contentType, body);
    try {
      return {
        order: await completeOrder(this.db, { ...who, orderId, fields }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }

  /** It takes no body. */
  @Post(":orderId/cancel")
  @HttpCode(200)
  @RequirePermission("maintenance:manage")
  async cancel(
    @Param("orderId") orderIdentifier: string,
    @Req() request: OrganizationRequest,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const orderId = identifier(orderIdentifier);
    try {
      return { order: await cancelOrder(this.db, { ...who, orderId }) };
    } catch (error) {
      throw refusal(error);
    }
  }
}
