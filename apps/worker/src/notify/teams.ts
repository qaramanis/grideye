// The Microsoft Teams channel adapter (TASKS.md T6.2, 2026-12-10): one POST to a Teams Workflows webhook
// (template "Send webhook alerts to a channel") for each message. The Office 365 Connector webhooks of
// Teams were retired in May 2026, so this adapter uses only the Workflows format: a message with one
// Adaptive Card (Microsoft Learn, "Create incoming webhooks with Workflows for Microsoft Teams").
// Limits from the same page: 28 KB for each message, and more than 4 requests in a second are throttled.
// Text in a TextBlock is Markdown, and text from the database can contain Markdown. Code makes the
// links; a link in stored text is broken up, so that it cannot point somewhere else.
import type { ChannelAdapter, ChannelMessage, MessageLink } from "./message";
import { postToWebhook } from "./post";

/** Under the 28 KB limit of a Teams webhook message, with room for the JSON of the envelope. */
const MAX_BYTES = 27_000;

type TextBlock = {
  type: "TextBlock";
  text: string;
  wrap: true;
  weight?: "Bolder";
  size?: "Small" | "Medium" | "Large";
  isSubtle?: boolean;
  spacing?: "None" | "Small" | "Medium";
  separator?: boolean;
};
type Container = { type: "Container"; items: TextBlock[]; separator: true; spacing: "Medium" };
type Element = TextBlock | Container;

/** Stored text as Markdown text that makes no link: `[x](y)` becomes `[x] (y)`. HTML shows as text. */
export function plainMarkdown(text: string): string {
  return text.replace(/\]\s*\(/g, "] (");
}

/** `[label](url)`. The label has no brackets, and the address has no parentheses. */
function markdownLink(link: MessageLink): string {
  const label = link.label.replace(/[[\]]/g, "");
  const url = link.url.replace(/\(/g, "%28").replace(/\)/g, "%29");
  return `[${label}](${url})`;
}

const text = (value: string, extra: Partial<TextBlock> = {}): TextBlock => ({
  type: "TextBlock",
  text: value,
  wrap: true,
  ...extra,
});

function itemContainer(item: ChannelMessage["items"][number]): Container {
  const items: TextBlock[] = [text(plainMarkdown(item.title), { weight: "Bolder" })];
  for (const line of item.lines) items.push(text(plainMarkdown(line), { spacing: "Small" }));
  if (item.links.length > 0) {
    items.push(text(item.links.map(markdownLink).join(" · "), { spacing: "Small" }));
  }
  return { type: "Container", items, separator: true, spacing: "Medium" };
}

/** The format of the Microsoft Learn samples. `msteams.width` gives the card the full width of the chat. */
function envelope(body: Element[]) {
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        contentUrl: null,
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.2",
          msteams: { width: "Full" },
          body,
        },
      },
    ],
  };
}

export type TeamsPayload = ReturnType<typeof envelope>;

/** The Workflows payload of a message. Items that do not fit in the size limit are left out, and counted. */
export function toTeamsPayload(message: ChannelMessage): TeamsPayload {
  const build = (count: number) => {
    const body: Element[] = [
      text(plainMarkdown(message.heading), { size: "Large", weight: "Bolder" }),
    ];
    if (message.intro) body.push(text(plainMarkdown(message.intro)));
    for (const item of message.items.slice(0, count)) body.push(itemContainer(item));
    const omitted = message.items.length - count;
    if (omitted > 0) {
      body.push(text(`${omitted} more ${omitted === 1 ? "item is" : "items are"} in GRIDEYE.`));
    }
    if (message.links.length > 0) {
      body.push(text(message.links.map(markdownLink).join(" · "), { separator: true }));
    }
    body.push(
      text(plainMarkdown(message.footer), { size: "Small", isSubtle: true, separator: true }),
    );
    return envelope(body);
  };
  for (let count = message.items.length; count > 0; count -= 1) {
    const payload = build(count);
    if (Buffer.byteLength(JSON.stringify(payload)) <= MAX_BYTES) return payload;
  }
  return build(0);
}

export function createTeamsAdapter(options: {
  webhookUrl: string;
  fetchImpl?: typeof fetch;
}): ChannelAdapter {
  return {
    channel: "teams",
    kind: "chat",
    // A 202 answer means that the workflow took the request. A later failure of the workflow (for
    // example a deleted channel) shows only in the run history of the workflow.
    send: (message) =>
      postToWebhook({
        name: "Teams",
        url: options.webhookUrl,
        body: toTeamsPayload(message),
        fetchImpl: options.fetchImpl,
      }),
  };
}
