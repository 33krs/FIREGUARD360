import {
  Injectable,
  Inject,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { PrismaClient, UserRole } from "../../../generated/prisma/client";
import {
  canonicalOrganizationId,
  inOrganization,
  WAIT_LIMITS,
} from "../../../common/organization-scope";
import { readBearerToken } from "./bearer-token";
import { readSessionToken } from "./session-cookie";
import { authenticateSession } from "../aplicacion/session-service";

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
/** Set only after membership and permission; pass it to `inOrganization`. */
export const REQUEST_ORGANIZATION = Symbol("requestOrganization");

interface SessionRequest {
  headers: { authorization?: unknown; cookie?: unknown };
  params?: { organizationId?: unknown } | null;
  [SESSION_ACCOUNT]?: string;
  [REQUEST_ORGANIZATION]?: string;
}

/** Whether a value received from outside names one of the roles. */
export function isRole(value: unknown): value is UserRole {
  return typeof value === "string" && Object.hasOwn(ROLE_PERMISSIONS, value);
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

/** Whether a role has a permission. An unknown role has none. */
export function roleGrants(role: string, permission: Permission): boolean {
  if (!Object.hasOwn(ROLE_PERMISSIONS, role)) return false;
  return ROLE_PERMISSIONS[role as UserRole].includes(permission);
}

/** Non-members get 404 so the organization is not revealed. */
async function authorizeMember(
  db: PrismaClient,
  request: SessionRequest,
  permission: Permission,
): Promise<boolean> {
  const organizationId = request.params?.organizationId;
  const accountId = request[SESSION_ACCOUNT];
  if (organizationId === undefined || !accountId) return false;
  // Lowercase: Prisma matches batched lookups by value.
  const canonicalId = canonicalOrganizationId(organizationId);
  if (!canonicalId) throw new NotFoundException();
  let membership;
  try {
    membership = await inOrganization(
      db,
      canonicalId,
      (tx) =>
        tx.user.findUnique({
          where: {
            organizationId_accountId: {
              organizationId: canonicalId,
              accountId,
            },
          },
          select: { role: true },
        }),
      WAIT_LIMITS,
    );
  } catch {
    Logger.error("Membership lookup failed", "AccessGuard");
    return false;
  }
  if (!membership) throw new NotFoundException();
  if (!roleGrants(membership.role, permission)) return false;
  request[REQUEST_ORGANIZATION] = canonicalId;
  return true;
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
    delete request[REQUEST_ORGANIZATION];
    // The app sends its token in `Authorization`, the web its cookie. A token
    // that was sent is the only identity, whatever the cookie says.
    const token =
      readBearerToken(request.headers.authorization) ??
      readSessionToken(request.headers.cookie);
    if (token === null) return false;
    const authenticated = authenticateSession(db, token)
      .then((account) => {
        if (!account) return false;
        request[SESSION_ACCOUNT] = account;
        return true;
      })
      .catch(() => {
        Logger.error("Session authentication dependency failed", "AccessGuard");
        // Not "no session": 403 would tell the client it is signed out while
        // the session stays open.
        throw new ServiceUnavailableException();
      });
    if (typeof permission !== "string") return authenticated;
    // Only `RequirePermission` sets it, with a `Permission`.
    return authenticated.then(
      (valid) =>
        valid && authorizeMember(db, request, permission as Permission),
    );
  }
}
