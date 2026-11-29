import { applyDecorators, Controller, Get, Header } from "@nestjs/common";
import { PublicRoute } from "../../identidad";
import {
  INVITATION_PAGE,
  INVITATION_SCRIPT,
  INVITATION_STYLE,
} from "./invitation-page";

const CONTENT_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** Nothing external, no framing, no caching and no referrer. */
const PageHeaders = (type: string) =>
  applyDecorators(
    Header("Content-Type", `${type}; charset=utf-8`),
    Header("Content-Security-Policy", CONTENT_POLICY),
    Header("Referrer-Policy", "no-referrer"),
    Header("Cache-Control", "no-store"),
    Header("X-Content-Type-Options", "nosniff"),
  );

/**
 * The page that accepts an invitation. Public and static: the token stays in
 * the browser, after "#", until the page sends it to the acceptance routes.
 */
@Controller()
export class InvitationPageController {
  @Get("invitacion")
  @PublicRoute()
  @PageHeaders("text/html")
  page(): string {
    return INVITATION_PAGE;
  }

  @Get("invitacion.js")
  @PublicRoute()
  @PageHeaders("text/javascript")
  script(): string {
    return INVITATION_SCRIPT;
  }

  @Get("invitacion.css")
  @PublicRoute()
  @PageHeaders("text/css")
  style(): string {
    return INVITATION_STYLE;
  }
}
