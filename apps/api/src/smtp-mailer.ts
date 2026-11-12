import * as nodemailer from "nodemailer";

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
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    async send(message: MailMessage): Promise<void> {
      try {
        // Accept one bare ASCII mailbox; never let SMTP parse a recipient list.
        if (
          !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+$/.test(message.to)
        ) {
          throw new Error("Invalid recipient");
        }
        const result = await transport.sendMail({
          from: config.from,
          to: message.to,
          subject: message.subject,
          text: message.text,
        });
        if (result.accepted.length !== 1 || result.rejected.length !== 0) {
          throw new Error("Recipient rejected");
        }
      } catch {
        throw new Error("Email delivery failed");
      }
    },
  };
}
