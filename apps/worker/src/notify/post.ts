// One JSON POST to a channel webhook (Slack, Teams), with the same error rules for each channel.
// The webhook address is a secret, so it never goes into an error text or a log line.
import { NOTIFY } from "../config";
import { ChannelError } from "./message";

export async function postToWebhook(options: {
  /** For the error text: "Slack" or "Teams". */
  name: string;
  url: string;
  body: unknown;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(options.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(options.body),
      signal: AbortSignal.timeout(NOTIFY.timeoutMs),
    });
  } catch (error) {
    // Only the error name: the text of a network error can hold the address.
    const name = error instanceof Error ? error.name : "unknown error";
    throw new ChannelError(`the ${options.name} request failed (${name})`, true);
  }
  if (response.ok) return;
  // A short code or message, for example Slack's `channel_not_found`.
  let code = (await response.text().catch(() => "")).trim().replace(/\s+/g, " ");
  if (code.length > 100) code = `${code.slice(0, 99)}…`;
  const text = `${options.name} answered HTTP ${response.status}${code ? `: ${code}` : ""}`;
  // 429: too many messages. BullMQ tries the job again after its backoff (15 s, then 30 s).
  if (response.status === 429) throw new ChannelError(text, true);
  // A 4xx answer (bad payload, unknown or archived channel) comes again for the same message.
  throw new ChannelError(text, response.status >= 500);
}
