import {
  Injectable,
  Inject,
  Logger,
  NotFoundException,
  Optional,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { PrismaClient, UserRole } from "./generated/prisma/client";
import { authenticateSession } from "./session-service";

export type Permission =
  | "read"
  | "movement:record"
  | "inspection:record"
  | "inventory:manage"
  | "maintenance:manage"
  | "users:manage"
  | "organization:manage";

export const PUBLIC_ROUTE = "fireguard:public";
export const PublicRoute = () => SetMetadata(PUBLIC_ROUTE, true);
export const AUTHENTICATED_ROUTE = "fireguard:authenticated";
export const AuthenticatedRoute = () => SetMetadata(AUTHENTICATED_ROUTE, true);
export const REQUIRED_PERMISSION = "fireguard:permission";
/** The route path must include `:organizationId`. */
export const RequirePermission = (permission: Permission) =>
  SetMetadata(REQUIRED_PERMISSION, permission);
export const SESSION_ACCOUNT = Symbol("sessionAccount");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SessionRequest {
  headers: { cookie?: unknown };
  params?: { organizationId?: unknown } | null;
  [SESSION_ACCOUNT]?: string;
}

export const ROLE_PERMISSIONS: Readonly<
  Record<UserRole, readonly Permission[]>
> = Object.freeze({
  Consulta: Object.freeze(["read"] as const),
  Operador: Object.freeze([
    "read",
    "movement:record",
    "inspection:record",
  ] as const),
  EncargadoMaterial: Object.freeze([
    "read",
    "movement:record",
    "inspection:record",
    "inventory:manage",
    "maintenance:manage",
  ] as const),
  Administrador: Object.freeze([
    "read",
    "movement:record",
    "inspection:record",
    "inventory:manage",
    "maintenance:manage",
    "users:manage",
    "organization:manage",
  ] as const),
});

/** Non-members get 404 so the organization is not revealed. */
async function authorizeMember(
  db: PrismaClient,
  request: SessionRequest,
  permission: string,
): Promise<boolean> {
  const organizationId = request.params?.organizationId;
  const accountId = request[SESSION_ACCOUNT];
  if (organizationId === undefined || !accountId) return false;
  if (typeof organizationId !== "string" || !UUID.test(organizationId))
    throw new NotFoundException();
  // Prisma matches batched lookups by value; the database returns lowercase.
  const canonicalId = organizationId.toLowerCase();
  let membership;
  try {
    membership = await db.user.findUnique({
      where: {
        organizationId_accountId: { organizationId: canonicalId, accountId },
      },
      select: { role: true },
    });
  } catch {
    Logger.error("Membership lookup failed", "AccessGuard");
    return false;
  }
  if (!membership) throw new NotFoundException();
  if (!Object.hasOwn(ROLE_PERMISSIONS, membership.role)) return false;
  const granted: readonly string[] = ROLE_PERMISSIONS[membership.role];
  return granted.includes(permission);
}

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Optional() @Inject("LOGIN_DATABASE") private readonly db?: PrismaClient,
  ) {}

  canActivate(context: ExecutionContext): boolean | Promise<boolean> {
    const handler = context.getHandler();
    const marker = (key: string) =>
      this.reflector.getAllAndOverride<unknown>(key, [handler]);
    const permission = marker(REQUIRED_PERMISSION);
    // A declared permission is never weakened by another marker.
    if (typeof permission !== "string") {
      if (marker(PUBLIC_ROUTE) === true) return true;
      if (marker(AUTHENTICATED_ROUTE) !== true) return false;
    }
    const db = this.db;
    if (!db) return false;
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
    const authenticated = authenticateSession(db, sessions[0].slice(8))
      .then((account) => {
        if (!account) return false;
        request[SESSION_ACCOUNT] = account;
        return true;
      })
      .catch(() => {
        Logger.error("Session authentication dependency failed", "AccessGuard");
        return false;
      });
    if (typeof permission !== "string") return authenticated;
    return authenticated.then(
      (valid) => valid && authorizeMember(db, request, permission),
    );
  }
}
