// The alert bot (TASKS.md T6.2): message texts, the Slack payload, the Slack adapter and the settings.
import { parseEnv, workerEnvSchema } from "@grideye/shared";
import { describe, expect, it } from "vitest";
import {
  type DigestContent,
  digestIntro,
  digestMessage,
  type EventFacts,
  eventAlertMessage,
  weatherAlertMessage,
} from "../src/notify/compose";
import { escalateEvent, escalateWeather } from "../src/score/escalation";
import { ChannelError, toPlainText } from "../src/notify/message";
import { createSlackAdapter, escapeSlack, toSlackPayload } from "../src/notify/slack";
import { createTeamsAdapter, plainMarkdown, toTeamsPayload } from "../src/notify/teams";

const WEBHOOK = "https://hooks.slack.com/services/T000/B000/secretpart";
const TEAMS =
  "https://default0000.00.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/abc/triggers/manual/paths/invoke?api-version=1&sig=secretsig";
const APP = "http://localhost:3000";

/** The alert-v1 level of the drone event of `facts()`: act now, unverified, in Bruges (city point). */
const explanation = () =>
  escalateEvent(
    {
      relevance: 3,
      evidenceStatus: "unverified",
      securityType: "drone",
      categories: ["sabotage_physical"],
      permitStage: null,
      organizations: [],
      demonstrationDate: null,
      point: { lon: 3.2247, lat: 51.2093 },
      precision: "city",
    },
    new Date("2026-12-10T09:00:00Z"),
  );

const facts = (overrides: Partial<EventFacts> = {}): EventFacts => ({
  eventId: "6f1c1b7e-2d1a-4a43-9a8e-3f5f0f2b4c11",
  headline: "Drone seen over Gezelle substation <!channel>",
  summary: "Police report a drone over the Gezelle substation near Bruges.",
  kind: "incident",
  categories: ["physical_security"],
  placeName: "Bruges",
  country: "BE",
  relevance: 3,
  evidenceStatus: "unverified",
  confidence: 0.3,
  sourceCount: 1,
  lastSeenAt: "2026-12-10T08:15:00.000Z",
  source: { url: "https://example.org/news|1", outlet: "Example News" },
  classifyVersion: "classify-v4",
  dataOrigin: "live",
  ...overrides,
});

const digest = (overrides: Partial<DigestContent> = {}): DigestContent => ({
  version: "digest-v1",
  date: "2026-12-10",
  windowHours: 24,
  windowEnd: "2026-12-10T06:00:00.000Z",
  status: "stay_alert",
  total: 3,
  actNow: 1,
  items: [facts(), facts({ relevance: 2, evidenceStatus: "corroborated", sourceCount: 2 })],
  ...overrides,
});

describe("message texts", () => {
  it("labels an unverified alert and gives the level with its four inputs", () => {
    const text = toPlainText(eventAlertMessage(facts(), explanation(), APP));
    expect(text).toContain("GRIDEYE alert: Prepare (unverified)");
    expect(text).toContain("Prepare: the owners check and prepare.");
    expect(text).toContain("UNVERIFIED: check it before you act.");
    expect(text).toMatch(
      /Rule: likelihood >= 70, ICS 2 \(Drones: drone, .*capped at 2: not confirmed\)/,
    );
    expect(text).toContain("unconfirmed, under 24 h: Prepare.");
    expect(text).toContain("GRIDEYE has no call channel, so call them.");
    expect(text).toMatch(/Nearest Elia Group substation: .* km from the place of the event\./);
    expect(text).toContain("team placeholders, not calibrated");
    expect(text).toContain("Confidence: 30% (one publisher only)");
    expect(text).toContain("Bruges, Belgium");
    expect(text).toContain(`${APP}/monitoring/events`);
    expect(text).toContain("not a probability");
  });

  it("gives no label to a corroborated event", () => {
    const text = toPlainText(
      eventAlertMessage(
        facts({ evidenceStatus: "corroborated", sourceCount: 2 }),
        explanation(),
        APP,
      ),
    );
    expect(text).not.toContain("UNVERIFIED");
    expect(text).toContain("2 independent publishers");
  });

  it("says that a weather alert is a forecast, and never makes a police call", () => {
    const x = escalateWeather({
      pct: 85,
      ics: 3,
      validation: "reported",
      hoursToEvent: 10,
      rule: "daily max gust >= 30 m/s",
      level: "Emergency",
      channel: "message + call + police call",
      who: "Crisis cell",
    });
    if (!x) throw new Error("no explanation");
    const text = toPlainText(
      weatherAlertMessage(
        {
          label: "Storm gusts",
          place: "Ostend",
          country: "BE",
          day: "2026-12-11",
          pct: 85,
          rule: "daily max gust >= 30 m/s",
          sopRuleId: "SOP-024",
          sopRule: "Storm with gusts over 100 km/h",
          firstActions: ["Check the line patrol plan"],
        },
        x,
        APP,
      ),
    );
    expect(text).toContain("GRIDEYE weather alert: Emergency");
    expect(text).toContain("model output, not a measurement");
    expect(text).toContain("Rule: likelihood >= 70 (85%), ICS 3");
    expect(text).toContain("GRIDEYE makes no call.");
    expect(text).toContain("Storm gusts: Ostend, Belgium");
    expect(text).toContain("SOP-024: Storm with gusts over 100 km/h");
    expect(text).toContain(`${APP}/monitoring/live-grid-map`);
  });

  it("counts the events of the digest", () => {
    expect(digestIntro(digest())).toBe(
      "Stay alert. Three events to act on in the last 24 hours. One needs action now. The 2 most urgent are below.",
    );
    expect(digestIntro(digest({ total: 0, actNow: 0, items: [], status: "calm" }))).toBe(
      "Calm. No event to act on in the last 24 hours.",
    );
    const text = toPlainText(digestMessage(digest(), APP));
    expect(text).toContain("1. Act now: Drone seen over Gezelle substation");
    expect(text).toContain("2. Prepare: ");
  });
});

describe("Slack payload", () => {
  it("escapes control text from the database", () => {
    expect(escapeSlack("<!channel> & <https://x|y>")).toBe(
      "&lt;!channel&gt; &amp; &lt;https://x|y&gt;",
    );
    const json = JSON.stringify(toSlackPayload(eventAlertMessage(facts(), explanation(), APP)));
    expect(json).not.toContain("<!channel>");
    // A `|` in an address would end the address of the link.
    expect(json).toContain("https://example.org/news%7C1|Source: Example News");
  });

  it("keeps the Block Kit limits and puts the footer last", () => {
    const many = digest({ items: Array.from({ length: 80 }, () => facts()) });
    const payload = toSlackPayload({
      ...digestMessage(many, APP),
      heading: "x".repeat(400),
    });
    expect(payload.blocks.length).toBeLessThanOrEqual(50);
    expect(payload.blocks.at(-1)?.type).toBe("context");
    const header = payload.blocks[0];
    expect(header?.type === "header" && header.text.text.length).toBe(150);
    expect(payload.unfurl_links).toBe(false);
  });
});

describe("Slack adapter", () => {
  const answer = (status: number, body = "", headers: Record<string, string> = {}) =>
    (async () => new Response(body, { status, headers })) as typeof fetch;

  it("sends one POST with JSON", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response("ok", { status: 200 });
    }) as typeof fetch;
    await createSlackAdapter({ webhookUrl: WEBHOOK, fetchImpl }).send(
      eventAlertMessage(facts(), explanation(), APP),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body)).blocks.length).toBeGreaterThan(0);
  });

  it("retries a rate limit and a server error, but not a bad webhook", async () => {
    const message = eventAlertMessage(facts(), explanation(), APP);
    const tryWith = (fetchImpl: typeof fetch) =>
      createSlackAdapter({ webhookUrl: WEBHOOK, fetchImpl })
        .send(message)
        .then(
          () => null,
          (error: unknown) => error,
        );

    const limited = await tryWith(answer(429, "rate_limited", { "retry-after": "2" }));
    expect(limited).toBeInstanceOf(ChannelError);
    expect((limited as ChannelError).retriable).toBe(true);

    expect(((await tryWith(answer(503))) as ChannelError).retriable).toBe(true);

    const gone = (await tryWith(answer(404, "channel_not_found"))) as ChannelError;
    expect(gone.retriable).toBe(false);
    expect(gone.message).toBe("Slack answered HTTP 404: channel_not_found");
  });

  it("never puts the webhook address in an error", async () => {
    const fetchImpl = (async () => {
      throw new TypeError(`fetch failed for ${WEBHOOK}`);
    }) as typeof fetch;
    const error = await createSlackAdapter({ webhookUrl: WEBHOOK, fetchImpl })
      .send(eventAlertMessage(facts(), explanation(), APP))
      .catch((caught: unknown) => caught);
    expect((error as ChannelError).retriable).toBe(true);
    expect(String((error as Error).message)).not.toContain("secretpart");
  });
});

describe("alert bot settings", () => {
  const base = {
    DATABASE_URL: "postgres://grideye:secret@127.0.0.1:5432/grideye",
    REDIS_URL: "redis://127.0.0.1:6379",
    ADMIN_TOKEN: "0123456789abcdef",
  };

  it("needs a Slack webhook in live mode", () => {
    expect(parseEnv(workerEnvSchema, base).NOTIFY_MODE).toBe("sandbox");
    expect(() => parseEnv(workerEnvSchema, { ...base, NOTIFY_MODE: "live" })).toThrow(
      /SLACK_WEBHOOK_URL/,
    );
    expect(
      parseEnv(workerEnvSchema, { ...base, NOTIFY_MODE: "live", SLACK_WEBHOOK_URL: WEBHOOK })
        .SLACK_WEBHOOK_URL,
    ).toBe(WEBHOOK);
  });

  it("accepts an SMTP server only with a sender and receivers, and never shows its password", () => {
    const smtp = "smtps://alerts:secretpass@smtp.example.org:465";
    const env = parseEnv(workerEnvSchema, {
      ...base,
      NOTIFY_MODE: "live",
      SMTP_URL: smtp,
      ALERT_EMAIL_FROM: "grideye@example.org",
      ALERT_EMAIL_TO: " ops@example.org, security@example.org ",
    });
    expect(env.ALERT_EMAIL_TO).toEqual(["ops@example.org", "security@example.org"]);
    let message = "";
    try {
      parseEnv(workerEnvSchema, { ...base, SMTP_URL: smtp });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("ALERT_EMAIL_FROM");
    expect(message).not.toContain("secretpass");
    expect(() =>
      parseEnv(workerEnvSchema, { ...base, SMTP_URL: "https://smtp.example.org" }),
    ).toThrow(/SMTP_URL/);
  });

  it("accepts only a Slack webhook address, and never shows it", () => {
    const other = "https://example.org/hook/secretpart";
    let message = "";
    try {
      parseEnv(workerEnvSchema, { ...base, SLACK_WEBHOOK_URL: other });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("SLACK_WEBHOOK_URL");
    expect(message).not.toContain("secretpart");
    expect(parseEnv(workerEnvSchema, { ...base, SLACK_WEBHOOK_URL: "" }).SLACK_WEBHOOK_URL).toBe(
      undefined,
    );
  });
});

describe("Teams payload", () => {
  it("sends one Adaptive Card in the Workflows format", () => {
    const payload = toTeamsPayload(eventAlertMessage(facts(), explanation(), APP));
    expect(payload.type).toBe("message");
    expect(payload.attachments).toHaveLength(1);
    const [attachment] = payload.attachments;
    expect(attachment?.contentType).toBe("application/vnd.microsoft.card.adaptive");
    expect(attachment?.content.type).toBe("AdaptiveCard");
    expect(attachment?.content.version).toBe("1.2");
    const json = JSON.stringify(payload);
    // Code makes the links: a `)` in an address would end the address.
    expect(json).toContain("[Source: Example News](https://example.org/news|1)");
    expect(json).toContain(`[Open the events in GRIDEYE](${APP}/monitoring/events)`);
  });

  it("makes no link from stored text", () => {
    expect(plainMarkdown("Read [this](https://evil.example) now")).toBe(
      "Read [this] (https://evil.example) now",
    );
    const json = JSON.stringify(
      toTeamsPayload(
        eventAlertMessage(
          facts({ summary: "See [the map](https://evil.example)." }),
          explanation(),
          APP,
        ),
      ),
    );
    expect(json).not.toContain("](https://evil.example)");
  });

  it("stays under the 28 KB limit and counts the items it leaves out", () => {
    const long = facts({ summary: "x".repeat(900) });
    const many = digest({ total: 80, items: Array.from({ length: 80 }, () => long) });
    const json = JSON.stringify(toTeamsPayload(digestMessage(many, APP)));
    expect(Buffer.byteLength(json)).toBeLessThanOrEqual(27_000);
    expect(json).toMatch(/\d+ more items are in GRIDEYE\./);
  });
});

describe("Teams adapter", () => {
  it("accepts the 202 of a workflow, and does not retry a bad request", async () => {
    const message = eventAlertMessage(facts(), explanation(), APP);
    const ok = (async () => new Response(null, { status: 202 })) as typeof fetch;
    await expect(
      createTeamsAdapter({ webhookUrl: TEAMS, fetchImpl: ok }).send(message),
    ).resolves.toBe(undefined);
    const bad = (async () => new Response("bad payload", { status: 400 })) as typeof fetch;
    const error = (await createTeamsAdapter({ webhookUrl: TEAMS, fetchImpl: bad })
      .send(message)
      .catch((caught: unknown) => caught)) as ChannelError;
    expect(error.retriable).toBe(false);
    expect(error.message).toBe("Teams answered HTTP 400: bad payload");
    expect(error.message).not.toContain("secretsig");
  });
});

describe("Teams settings", () => {
  const base = {
    DATABASE_URL: "postgres://grideye:secret@127.0.0.1:5432/grideye",
    REDIS_URL: "redis://127.0.0.1:6379",
    ADMIN_TOKEN: "0123456789abcdef",
  };

  it("accepts a Power Automate address, and live mode with Teams only", () => {
    const env = parseEnv(workerEnvSchema, {
      ...base,
      NOTIFY_MODE: "live",
      TEAMS_WEBHOOK_URL: TEAMS,
    });
    expect(env.TEAMS_WEBHOOK_URL).toBe(TEAMS);
    expect(env.SLACK_WEBHOOK_URL).toBe(undefined);
    const legacy =
      "https://prod-01.westeurope.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?sig=x";
    expect(
      parseEnv(workerEnvSchema, { ...base, TEAMS_WEBHOOK_URL: legacy }).TEAMS_WEBHOOK_URL,
    ).toBe(legacy);
  });

  it("refuses another host, and never shows the address", () => {
    let message = "";
    try {
      parseEnv(workerEnvSchema, {
        ...base,
        TEAMS_WEBHOOK_URL: "https://example.webhook.office.com/webhookb2/secretpart",
      });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("TEAMS_WEBHOOK_URL");
    expect(message).not.toContain("secretpart");
  });
});
