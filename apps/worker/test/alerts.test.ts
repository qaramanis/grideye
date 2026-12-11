// The alert rule `alert-v1` (score/escalation.ts): the cells of the rules heatmap part B, the four inputs
// of a news event, the route of each cell, the channel slots of the notify stage and the email adapter.
import { notifyChannelSwitches } from "@grideye/shared";
import { describe, expect, it } from "vitest";
import { createEmailAdapter, type MailTransport, smtpChannelError } from "../src/notify/email";
import { channelIsOn, slotsFor } from "../src/notify/index";
import type { ChannelAdapter, ChannelMessage } from "../src/notify/message";
import {
  type EventInput,
  escalateEvent,
  escalateWeather,
  makesAlert,
  nearestSite,
  routeOf,
} from "../src/score/escalation";
import { SITES } from "../src/score/sites-data";
import { heatmapCell } from "../src/weather/rules";

const NOW = new Date("2026-12-10T09:00:00Z");

/** A confirmed regulation decision with the action level 2: the most common active event. */
const input = (overrides: Partial<EventInput> = {}): EventInput => ({
  relevance: 2,
  evidenceStatus: "confirmed",
  securityType: null,
  categories: ["regulation_policy"],
  permitStage: null,
  organizations: [],
  demonstrationDate: null,
  point: null,
  precision: "country",
  ...overrides,
});

describe("rules heatmap part B", () => {
  it("gives the cells of the workbook", () => {
    expect(heatmapCell("< 40", 3, "confirmed", 200)).toMatchObject({
      level: "Emergency",
      channel: "email + police call",
    });
    expect(heatmapCell(">= 70", 2, "reported", 5)).toMatchObject({
      level: "Emergency",
      channel: "message + call + police call",
    });
    expect(heatmapCell(">= 70", 2, "confirmed", 30)).toMatchObject({
      level: "Act",
      channel: "message + call",
    });
    expect(heatmapCell("40-69", 2, "unconfirmed", 0)).toMatchObject({
      level: "Prepare",
      channel: "email",
    });
    expect(heatmapCell("40-69", 0, "confirmed", 0)).toMatchObject({ level: "Prepare" });
    expect(heatmapCell("< 40", 1, "confirmed", 0)).toMatchObject({ level: "Watch" });
  });

  it("routes the channel words, and never routes a police call to a channel", () => {
    expect(routeOf("email")).toEqual({ email: true, chat: false, call: false, police: false });
    expect(routeOf("message + call")).toEqual({
      email: false,
      chat: true,
      call: true,
      police: false,
    });
    expect(routeOf("email + police call")).toEqual({
      email: true,
      chat: false,
      call: false,
      police: true,
    });
    expect(routeOf("message + call + police call")).toEqual({
      email: false,
      chat: true,
      call: true,
      police: true,
    });
    expect(makesAlert("Watch")).toBe(false);
    expect(makesAlert("Prepare")).toBe(true);
  });
});

describe("news event inputs (part A, reduced)", () => {
  it("makes a confirmed decision to prepare a Prepare alert by email", () => {
    const x = escalateEvent(input(), NOW);
    expect(x.likelihood.band).toBe("40-69");
    expect(x.ics.value).toBe(1);
    expect(x.validation.value).toBe("confirmed_or_reported");
    expect(x.time.band).toBe("under 24 h");
    expect(x.level).toBe("Prepare");
    expect(x.route).toMatchObject({ email: true, chat: false });
  });

  it("makes no alert for context news", () => {
    const x = escalateEvent(input({ relevance: 1, categories: ["geopolitics_trade"] }), NOW);
    expect(x.likelihood.band).toBe("< 40");
    expect(x.ics).toMatchObject({ value: 1, threat: "Geopolitics" });
    expect(makesAlert(x.level)).toBe(false);
  });

  it("gives an attack that names Elia or 50Hertz ICS 3 and escalates it when it is confirmed", () => {
    const x = escalateEvent(
      input({
        relevance: 3,
        securityType: "sabotage",
        categories: ["sabotage_physical"],
        organizations: ["50Hertz Transmission"],
      }),
      NOW,
    );
    expect(x.ics).toMatchObject({ value: 3, threat: "Sabotage / arson" });
    expect(x.level).toBe("Emergency");
    expect(x.route).toEqual({ email: false, chat: true, call: true, police: true });
  });

  it("caps an unconfirmed item at ICS 2", () => {
    const x = escalateEvent(
      input({
        relevance: 3,
        evidenceStatus: "unverified",
        securityType: "arson",
        organizations: ["Elia"],
      }),
      NOW,
    );
    expect(x.ics.value).toBe(2);
    expect(x.ics.reason).toContain("capped at 2");
    expect(x.level).toBe("Prepare");
  });

  it("lowers the likelihood band of a disputed event", () => {
    const x = escalateEvent(input({ relevance: 3, evidenceStatus: "disputed" }), NOW);
    expect(x.likelihood.band).toBe("40-69");
    expect(x.validation.value).toBe("unconfirmed");
  });

  it("uses the distance to an Elia Group substation only for a precise place", () => {
    const [name, , , lon, lat] = SITES[0]!;
    const near = { point: { lon, lat }, securityType: "theft", relevance: 2 } as const;
    const city = escalateEvent(input({ ...near, precision: "city" }), NOW);
    expect(city.ics.value).toBe(3);
    expect(city.site).toMatchObject({ name, km: 0 });
    const region = escalateEvent(input({ ...near, precision: "region" }), NOW);
    expect(region.ics.value).toBe(2);
    expect(region.site).toBe(null);
  });

  it("shows no site for news whose rule does not read the distance", () => {
    const [, , , lon, lat] = SITES[0]!;
    const x = escalateEvent(input({ point: { lon, lat }, precision: "city" }), NOW);
    expect(x.ics.threat).toBe("Grid incidents, supply and other energy news");
    expect(x.site).toBe(null);
  });

  it("needs a street or exact place for the 5 km blockade rule", () => {
    const [, , , lon, lat] = SITES[0]!;
    const blockade = { point: { lon, lat }, securityType: "blockade", relevance: 2 } as const;
    expect(escalateEvent(input({ ...blockade, precision: "street" }), NOW).ics.value).toBe(3);
    expect(escalateEvent(input({ ...blockade, precision: "city" }), NOW).ics.value).toBe(2);
  });

  it("takes the time to the event from an announced demonstration date", () => {
    const x = escalateEvent(
      input({ categories: ["protest_public_order"], demonstrationDate: "2026-12-15" }),
      NOW,
    );
    expect(x.time.band).toBe("3-7 days");
    expect(x.time.reason).toContain("2026-12-15");
    const words = escalateEvent(input({ demonstrationDate: "next Saturday" }), NOW);
    expect(words.time.hours).toBe(0);
  });

  it("finds an Elia Group substation near Brussels and Berlin", () => {
    expect(nearestSite(4.3525, 50.8467)!.km).toBeLessThan(25);
    expect(nearestSite(13.405, 52.52)!.km).toBeLessThan(25);
  });
});

describe("weather forecast items", () => {
  it("keeps the stored level, channel and percentage", () => {
    const x = escalateWeather({
      pct: 55,
      ics: 2,
      validation: "unconfirmed",
      hoursToEvent: 40,
      rule: "gust >= 25 m/s",
      level: "Prepare",
      channel: "email",
      who: null,
    });
    expect(x).toMatchObject({
      level: "Prepare",
      channel: "email",
      likelihood: { band: "40-69", pct: 55 },
      time: { band: "1-3 days" },
    });
    const unknownLevel = {
      pct: 55,
      ics: 2,
      validation: "unconfirmed",
      hoursToEvent: 40,
      rule: "",
      level: "Unknown",
      channel: "",
      who: null,
    };
    expect(escalateWeather(unknownLevel)).toBe(null);
  });
});

describe("channel slots", () => {
  const adapter = (channel: string, kind: ChannelAdapter["kind"]): ChannelAdapter => ({
    channel,
    kind,
    send: async () => undefined,
  });
  const slack = adapter("slack", "chat");
  const teams = adapter("teams", "chat");
  const email = adapter("email", "email");

  it("sends an alert only to the kinds of its cell, and names a kind with no channel", () => {
    expect(slotsFor([slack, teams, email], ["chat"]).map((slot) => slot.channel)).toEqual([
      "slack",
      "teams",
    ]);
    expect(slotsFor([slack], ["email"])).toEqual([{ channel: "email", adapter: null }]);
  });

  it("sends the digest to every channel, and records it for 'none' when no channel is set", () => {
    expect(slotsFor([slack, email], undefined).map((slot) => slot.channel)).toEqual([
      "slack",
      "email",
    ]);
    expect(slotsFor([], undefined)).toEqual([{ channel: "none", adapter: null }]);
  });
});

describe("channel switches (Settings page)", () => {
  it("keeps every channel on when nothing is stored, or when a value is not false", () => {
    expect(notifyChannelSwitches(undefined)).toEqual({ slack: true, teams: true, email: true });
    expect(notifyChannelSwitches("broken")).toEqual({ slack: true, teams: true, email: true });
    expect(notifyChannelSwitches({ slack: false, teams: "no", other: false })).toEqual({
      slack: false,
      teams: true,
      email: true,
    });
  });

  it("stops a channel that is off, and a slot with no channel when its kind is all off", () => {
    const switches = notifyChannelSwitches({ slack: false, email: false });
    expect(channelIsOn("slack", switches)).toBe(false);
    expect(channelIsOn("teams", switches)).toBe(true);
    expect(channelIsOn("email", switches)).toBe(false);
    // "chat" is the slot of an alert when no Slack or Teams channel is set.
    expect(channelIsOn("chat", switches)).toBe(true);
    expect(channelIsOn("chat", { ...switches, teams: false })).toBe(false);
    // "none" is the sandbox record when no channel is set.
    expect(channelIsOn("none", switches)).toBe(true);
    expect(channelIsOn("none", { slack: false, teams: false, email: false })).toBe(false);
  });
});

describe("email adapter", () => {
  const message: ChannelMessage = {
    heading: "GRIDEYE alert: Prepare",
    intro: "Prepare: the owners check and prepare.",
    items: [],
    links: [],
    footer: "Rule alert-v1.",
  };

  it("sends one plain-text email to all receivers", async () => {
    const sent: Parameters<MailTransport["sendMail"]>[0][] = [];
    const transport: MailTransport = {
      sendMail: async (mail) => {
        sent.push(mail);
        return {};
      },
    };
    await createEmailAdapter({
      url: "smtps://u:secretpass@smtp.example.org",
      from: "grideye@example.org",
      to: ["ops@example.org", "security@example.org"],
      transport,
    }).send(message);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      from: "grideye@example.org",
      to: ["ops@example.org", "security@example.org"],
      subject: "GRIDEYE alert: Prepare",
    });
    expect(sent[0]!.text).toContain("Prepare: the owners check and prepare.");
  });

  it("retries a temporary SMTP error, not a refused login, and never shows the password", async () => {
    expect(smtpChannelError({ responseCode: 451, code: "EENVELOPE" }).retriable).toBe(true);
    expect(smtpChannelError({ responseCode: 535, code: "EAUTH" }).retriable).toBe(false);
    expect(smtpChannelError({ code: "EAUTH" }).retriable).toBe(false);
    expect(smtpChannelError({ code: "ECONNECTION" }).retriable).toBe(true);
    const failing: MailTransport = {
      sendMail: async () => {
        throw Object.assign(new Error("connect to smtps://u:secretpass@smtp.example.org failed"), {
          code: "ECONNECTION",
        });
      },
    };
    const error = (await createEmailAdapter({
      url: "smtps://u:secretpass@smtp.example.org",
      from: "grideye@example.org",
      to: ["ops@example.org"],
      transport: failing,
    })
      .send(message)
      .catch((caught: unknown) => caught)) as Error;
    expect(error.message).toBe("the email was not sent (ECONNECTION)");
    expect(error.message).not.toContain("secretpass");
  });
});
