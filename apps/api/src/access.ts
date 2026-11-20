import {
  Injectable,
  Inject,
  Logger,
  Optional,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { PrismaClient } from "./generated/prisma/client";
import { authenticateSession } from "./session-service";

export const PUBLIC_ROUTE = "fireguard:public";
export const PublicRoute = () => SetMetadata(PUBLIC_ROUTE, true);
export const AUTHENTICATED_ROUTE = "fireguard:authenticated";
export const AuthenticatedRoute = () => SetMetadata(AUTHENTICATED_ROUTE, true);
export const SESSION_ACCOUNT = Symbol("sessionAccount");

interface SessionRequest {
  headers: { cookie?: unknown };
  [SESSION_ACCOUNT]?: string;
}

export const ROLE_PERMISSIONS = Object.freeze({
  Consulta: Object.freeze(["read"]),
  Operador: Object.freeze(["read", "movement:record", "inspection:record"]),
  EncargadoMaterial: Object.freeze([
    "read",
    "movement:record",
    "inspection:record",
    "inventory:manage",
    "maintenance:manage",
  ]),
  Administrador: Object.freeze([
    "read",
    "movement:record",
    "inspection:record",
    "inventory:manage",
    "maintenance:manage",
    "users:manage",
    "organization:manage",
  ]),
});

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Optional() @Inject("LOGIN_DATABASE") private readonly db?: PrismaClient,
  ) {}

  canActivate(context: ExecutionContext): boolean | Promise<boolean> {
    const handler = context.getHandler();
    if (
      this.reflector.getAllAndOverride<unknown>(PUBLIC_ROUTE, [handler]) ===
      true
    )
      return true;
    if (
      this.reflector.getAllAndOverride<unknown>(AUTHENTICATED_ROUTE, [
        handler,
      ]) !== true ||
      !this.db
    )
      return false;
    const request = context.switchToHttp().getRequest<SessionRequest>();
    delete request[SESSION_ACCOUNT];
    if (typeof request.headers.cookie !== "string") return false;
    const cookies = request.headers.cookie
      .split(";")
      .map((part) => part.trim());
    const sessions = cookies.filter(
      (part) => part.split("=", 1)[0].trim() === "session",
    );
    if (sessions.length !== 1 || !sessions[0].startsWith("session="))
      return false;
    return authenticateSession(this.db, sessions[0].slice(8))
      .then((account) => {
        if (!account) return false;
        request[SESSION_ACCOUNT] = account;
        return true;
      })
      .catch(() => {
        Logger.error("Session authentication dependency failed", "AccessGuard");
        return false;
      });
  }
}
