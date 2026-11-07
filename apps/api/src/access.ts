import {
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";

export const PUBLIC_ROUTE = "fireguard:public";
export const PublicRoute = () => SetMetadata(PUBLIC_ROUTE, true);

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
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // No request identity is trusted until authenticated sessions are implemented.
    return (
      this.reflector.getAllAndOverride<unknown>(PUBLIC_ROUTE, [
        context.getHandler(),
      ]) === true
    );
  }
}
