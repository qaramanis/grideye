// The Slack channel adapter (decision D1, 2026-12-10): one POST to an incoming webhook for each message.
// Text in a message comes from the database (Claude headlines, outlet names), so it is escaped: it can
// make no link, mention (`<!channel>`) or other Slack control sequence.
import { type ChannelAdapter, type ChannelMessage, type MessageLink, toPlainText } from "./message";
import { postToWebhook } from "./post";

/** Limits of Slack Block Kit. */
const HEADER_MAX = 150;
const SECTION_MAX = 3000;
const MAX_BLOCKS = 50;

/** Escapes the three characters that Slack reads as control characters in message text. */
export function escapeSlack(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** `<url|label>`. The address is normalized before (safeUrl), and a `|` in it would end the address. */
function slackLink(link: MessageLink): string {
  return `<${link.url.replace(/\|/g, "%7C")}|${escapeSlack(link.label)}>`;
}

type Block =
  | { type: "header"; text: { type: "plain_text"; text: string; emoji: false } }
  | { type: "section"; text: { type: "mrkdwn"; text: string } }
  | { type: "context"; elements: Array<{ type: "mrkdwn"; text: string }> }
  | { type: "divider" };

const section = (text: string): Block => ({
  type: "section",
  text: { type: "mrkdwn", text: truncate(text, SECTION_MAX) },
});

export interface SlackPayload {
  /** The fallback text: notifications and clients with no blocks show it. */
  text: string;
  blocks: Block[];
  unfurl_links: false;
  unfurl_media: false;
}

/** The Block Kit payload of a message. */
export function toSlackPayload(message: ChannelMessage): SlackPayload {
  const blocks: Block[] = [
    {
      type: "header",
      text: { type: "plain_text", text: truncate(message.heading, HEADER_MAX), emoji: false },
    },
  ];
  if (message.intro) blocks.push(section(escapeSlack(message.intro)));
  if (message.items.length > 0) blocks.push({ type: "divider" });
  for (const item of message.items) {
    const lines = [`*${escapeSlack(item.title)}*`, ...item.lines.map(escapeSlack)];
    if (item.links.length > 0) lines.push(item.links.map(slackLink).join("  ·  "));
    blocks.push(section(lines.join("\n")));
  }
  if (message.links.length > 0) blocks.push(section(message.links.map(slackLink).join("  ·  ")));
  // The footer is always the last block: keep room for it.
  const footer: Block = {
    type: "context",
    elements: [{ type: "mrkdwn", text: truncate(escapeSlack(message.footer), SECTION_MAX) }],
  };
  return {
    text: truncate(toPlainText({ ...message, items: [], links: [] }), SECTION_MAX),
    blocks: [...blocks.slice(0, MAX_BLOCKS - 1), footer],
    // No preview of the news pages: the message shows only our own text and the links.
    unfurl_links: false,
    unfurl_media: false,
  };
}

export function createSlackAdapter(options: {
  webhookUrl: string;
  fetchImpl?: typeof fetch;
}): ChannelAdapter {
  return {
    channel: "slack",
    kind: "chat",
    send: (message) =>
      postToWebhook({
        name: "Slack",
        url: options.webhookUrl,
        body: toSlackPayload(message),
        fetchImpl: options.fetchImpl,
      }),
  };
}
