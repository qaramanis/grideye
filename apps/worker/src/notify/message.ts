// The message of the alert bot, with no channel format in it (CLAUDE.md §4 `notify`). Code builds it
// from the database: the alert and the digest give a ChannelMessage, and each channel adapter draws it
// in its own format. The plain text goes into the `notification` row, and is the text of the push
// notification.

export interface MessageLink {
  label: string;
  url: string;
}

export interface MessageItem {
  title: string;
  /** Short lines under the title. */
  lines: string[];
  /** Shown on one line after the other lines. */
  links: MessageLink[];
}

export interface ChannelMessage {
  /** At most one short line. */
  heading: string;
  intro: string;
  items: MessageItem[];
  links: MessageLink[];
  /** How the texts and the numbers were made, and the versions. */
  footer: string;
}

/** Only http and https links go into a message. Returns the normalized address, or null. */
export function safeUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** The plain text of a message: for the `notification` row, the sandbox and the notification preview. */
export function toPlainText(message: ChannelMessage): string {
  const parts: string[] = [message.heading, message.intro];
  message.items.forEach((item, index) => {
    const lines = [`${index + 1}. ${item.title}`, ...item.lines.map((line) => `   ${line}`)];
    for (const link of item.links) lines.push(`   ${link.label}: ${link.url}`);
    parts.push(lines.join("\n"));
  });
  if (message.links.length > 0) {
    parts.push(message.links.map((link) => `${link.label}: ${link.url}`).join("\n"));
  }
  parts.push(message.footer);
  return parts.filter((part) => part.length > 0).join("\n\n");
}

/**
 * The kinds of channel that the rules heatmap names (alert-v1): "message" goes to the chat channels
 * (Slack, Teams), "email" to the email channel.
 */
export type ChannelKind = "chat" | "email";

/** A channel adapter (decision D1: Slack and Teams; email for alert-v1). It sends one message, or throws a ChannelError. */
export interface ChannelAdapter {
  readonly channel: string;
  readonly kind: ChannelKind;
  send(message: ChannelMessage): Promise<void>;
}

export class ChannelError extends Error {
  constructor(
    message: string,
    /** True: a later try can work (rate limit, server error, network). False: retrying cannot help. */
    readonly retriable: boolean,
  ) {
    super(message);
    this.name = "ChannelError";
  }
}
