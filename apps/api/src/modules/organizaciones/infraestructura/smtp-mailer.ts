import { isIP } from "node:net";
import * as nodemailer from "nodemailer";
import { isMailbox } from "../../../common/email";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface MailSender {
  send(message: MailMessage): Promise<void>;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
}

/** A failed send. The reason carries codes only, so it is safe to log. */
export class MailDeliveryError extends Error {
  constructor(readonly reason: string) {
    super("Email delivery failed");
  }
}

/** The library's error code and the server's reply code, never their text. */
function failureReason(error: unknown): string {
  const { code, responseCode } = (error ?? {}) as {
    code?: unknown;
    responseCode?: unknown;
  };
  const codes = [
    typeof code === "string" && /^[A-Z_]+$/.test(code) ? code : "",
    Number.isInteger(responseCode) ? String(responseCode) : "",
  ].filter(Boolean);
  return codes.join(" ") || "unknown error";
}

export function createSmtpMailer(config: SmtpConfig): MailSender {
  if (
    !config.host ||
    !Number.isInteger(config.port) ||
    config.port < 1 ||
    config.port > 65535 ||
    !config.user ||
    !config.password ||
    !config.from
  ) {
    throw new Error("Invalid SMTP configuration");
  }
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure,
    tls: { rejectUnauthorized: true },
    auth: { user: config.user, pass: config.password },
    // Log in even if the server does not offer it: no mail goes out without.
    forceAuth: true,
    disableFileAccess: true,
    disableUrlAccess: true,
    // The defaults reach ten minutes. A send must fail well before the five
    // minutes after which it counts as interrupted and is retried.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    dnsTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    async send(message: MailMessage): Promise<void> {
      // Never let SMTP parse a recipient list.
      if (!isMailbox(message.to)) {
        throw new MailDeliveryError("invalid recipient");
      }
      let result;
      try {
        result = await transport.sendMail({
          from: config.from,
          to: message.to,
          subject: message.subject,
          text: message.text,
        });
      } catch (error) {
        throw new MailDeliveryError(failureReason(error));
      }
      if (result.accepted.length !== 1 || result.rejected.length !== 0) {
        throw new MailDeliveryError("recipient not accepted");
      }
    },
  };
}

/** Read the SMTP settings. Errors name the setting, never its value. */
export function createConfiguredSmtpMailer(
  env: Record<string, string | undefined>,
): MailSender {
  const read = (name: string): string => {
    const value = env[name];
    if (!value) throw new Error(`missing ${name}`);
    return value;
  };
  const host = read("SMTP_HOST");
  const port = read("SMTP_PORT");
  const secure = read("SMTP_SECURE");
  const user = read("SMTP_USER");
  const password = read("SMTP_PASSWORD");
  const from = read("SMTP_FROM");
  // A name or an address: no scheme, port or spaces.
  if (!isIP(host) && !/^[A-Za-z0-9._-]+$/.test(host)) {
    throw new Error("invalid SMTP_HOST");
  }
  if (!/^[0-9]+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error("invalid SMTP_PORT");
  }
  if (secure !== "true" && secure !== "false") {
    throw new Error("invalid SMTP_SECURE");
  }
  // "address" or "Name <address>", with quotes only around the whole name.
  // The library parses the whole value, so a stray quote or parenthesis in the
  // name can leave the sender empty or change it.
  const named = /^(?:"[^"\\<>]*"|[^<>@,;:"()\\]*)\s*<([^<>]+)>$/.exec(from);
  const sender = named?.[1] ?? from;
  if (!isMailbox(sender)) throw new Error("invalid SMTP_FROM");
  return createSmtpMailer({
    host,
    port: Number(port),
    secure: secure === "true",
    user,
    password,
    from,
  });
}
