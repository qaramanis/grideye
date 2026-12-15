// The email channel of the alert bot (alert-v1, user request of 2026-12-10): the rules heatmap sends the
// Prepare alerts and most Act alerts by email. One plain-text SMTP message for each message, to the
// addresses of ALERT_EMAIL_TO. SMTP_URL holds the password, so it never goes into an error or a log line.
import nodemailer from "nodemailer";
import { NOTIFY } from "../config";
import { type ChannelAdapter, ChannelError, toPlainText } from "./message";

/** The part of a nodemailer transport that the adapter uses (a test gives its own). */
export interface MailTransport {
  sendMail(mail: { from: string; to: string[]; subject: string; text: string }): Promise<unknown>;
}

/**
 * An SMTP error as a ChannelError. An SMTP answer of 4xx is temporary (a later try can work), 5xx is
 * permanent. With no answer (network, time-out), a later try can work. The text has only the code.
 */
export function smtpChannelError(error: unknown): ChannelError {
  const fields = (typeof error === "object" && error !== null ? error : {}) as {
    code?: unknown;
    responseCode?: unknown;
  };
  const code = typeof fields.code === "string" ? fields.code : null;
  const answer = typeof fields.responseCode === "number" ? fields.responseCode : null;
  if (answer !== null) {
    return new ChannelError(
      `the mail server answered ${answer}${code ? ` (${code})` : ""}`,
      answer < 500,
    );
  }
  if (code === "EAUTH" || code === "EENVELOPE") {
    return new ChannelError(`the mail server refused the message (${code})`, false);
  }
  return new ChannelError(`the email was not sent (${code ?? "unknown error"})`, true);
}

export function createEmailAdapter(options: {
  /** `smtp://` or `smtps://` with the user and the password. */
  url: string;
  from: string;
  to: string[];
  transport?: MailTransport;
}): ChannelAdapter {
  const transport: MailTransport =
    options.transport ??
    nodemailer.createTransport({
      url: options.url,
      connectionTimeout: NOTIFY.timeoutMs,
      greetingTimeout: NOTIFY.timeoutMs,
      socketTimeout: NOTIFY.timeoutMs,
    });
  return {
    channel: "email",
    kind: "email",
    async send(message) {
      try {
        await transport.sendMail({
          from: options.from,
          to: options.to,
          subject: message.heading,
          text: toPlainText(message),
        });
      } catch (error) {
        throw smtpChannelError(error);
      }
    },
  };
}
