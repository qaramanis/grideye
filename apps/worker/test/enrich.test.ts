import { describe, expect, it } from "vitest";
import { decideJoin, type JoinCandidate } from "../src/enrich/cluster";
import { assessEvidence, type EvidenceDoc, titlePolarity } from "../src/enrich/evidence";
import { decideGate } from "../src/enrich/gate";
import { pickSurvivor } from "../src/enrich/merge";
import { applyAnchor, evaluateRules } from "../src/enrich/prefilter";

describe("prefilter-v3 rules", () => {
  const rule = (title: string, sourceTier = 2, lead: string | null = null) =>
    evaluateRules({ title, lead, sourceTier });

  it("passes an item that names 50Hertz or Elia", () => {
    const signals = rule("50Hertz names a new head of system operations");
    expect(signals.passed).toBe(true);
    expect(signals.rule).toBe("tracked_name");
    expect(signals.tsos).toEqual(["50hertz"]);
    // "Elia" is also a first name: it counts only with a grid word.
    expect(rule("Elia wins the school prize").rule).not.toBe("tracked_name");
    expect(rule("Elia starts work on a new substation").rule).toBe("tracked_name");
  });

  it("gives the name of a project no rule of its own (v3)", () => {
    // With a category word and a grid word the item passes as each other item does.
    expect(rule("Court hears appeal against Ventilus power line").rule).toBe("category_and_grid");
    // The name alone is not a signal.
    expect(rule("Ventilus: what happens next").passed).toBe(false);
  });

  it("passes a risk category word together with a grid word", () => {
    const signals = rule("Storm damage delays the offshore wind grid connection");
    expect(signals.rule).toBe("category_and_grid");
    expect(signals.categories.weather_climate).toBeDefined();
    // A text with an outage word passes on the incident rule, which comes first.
    expect(rule("Deadly storm rocks Paraguay, massive blackouts in the capital").rule).toBe(
      "grid_incident",
    );
  });

  it("skips a security item that has no energy word, also in the core scope area", () => {
    const signals = rule(
      "National and farmers protests to bring Brussels to standstill on Thursday",
    );
    expect(signals).toMatchObject({ passed: false, rule: "no_grid_context" });
    expect(signals.places.some((place) => place.key === "be-brussels")).toBe(true);
    // The same protest passes when it is against an energy project.
    expect(rule("Farmers protest against the new high-voltage line in Brussels").passed).toBe(true);
  });

  it("passes a grid incident on its own words, in four languages", () => {
    for (const title of [
      "Two major power lines are out in Belgium",
      "Stroomstoring in Gent: 20.000 gezinnen zonder stroom",
      "Panne de courant à Liège ce matin",
      "Stromausfall in Aurich",
      "Fire at a substation near Antwerp",
    ]) {
      expect(rule(title), title).toMatchObject({ passed: true, rule: "grid_incident" });
    }
    expect(rule("Stromausfall in Aurich").incidentTerms.length).toBeGreaterThan(0);
  });

  it("skips general news, with the reason", () => {
    expect(rule("Exotic spiders gaining ground in Belgium")).toMatchObject({
      passed: false,
      rule: "no_signal",
    });
    expect(rule("New substation opens next year")).toMatchObject({
      passed: false,
      rule: "no_risk_signal",
    });
    expect(rule("James Webb telescope finds exomoons beyond our solar system").gridTerms).toEqual(
      [],
    );
  });

  it("passes an official source only with one more signal", () => {
    expect(rule("Consultation on the electricity grid tariffs", 1).rule).toBe("official_source");
    expect(rule("Mark your calendars for the annual conference", 1).passed).toBe(false);
  });

  it("lets a close anchor pass an article that has an energy signal, never a vector alone", () => {
    const anchor = { category: "sabotage_physical" as const, similarity: 0.6 };
    const gridOnly = applyAnchor(rule("New substation opens next year"), anchor, 0.43);
    expect(gridOnly).toMatchObject({ passed: true, rule: "anchor_similarity" });
    const noSignal = applyAnchor(rule("Exotic spiders gaining ground"), anchor, 0.43);
    expect(noSignal).toMatchObject({ passed: false, rule: "no_signal" });
    // A category word and a core place, but no energy word: the anchor does not pass it.
    const protest = applyAnchor(
      rule("National and farmers protests to bring Brussels to standstill on Thursday"),
      { category: "protest_public_order", similarity: 0.7 },
      0.43,
    );
    expect(protest).toMatchObject({ passed: false, rule: "no_grid_context" });
    const far = applyAnchor(
      rule("New substation opens next year"),
      { ...anchor, similarity: 0.2 },
      0.43,
    );
    expect(far.passed).toBe(false);
    expect(far.anchor?.similarity).toBe(0.2);
  });
});

describe("gate-v1", () => {
  const gate = (
    relevance: 0 | 1 | 2 | 3,
    kind: Parameters<typeof decideGate>[0]["kind"] = "incident",
    energySpecific = true,
  ) => decideGate({ relevance, kind, energySpecific }, 2);

  it("shows only an energy event that Elia Group must act on or prepare for", () => {
    expect(gate(3)).toEqual({ status: "active", reason: "act_now" });
    expect(gate(2, "decision")).toEqual({ status: "active", reason: "prepare" });
  });

  it("dismisses the other events, with the reason", () => {
    expect(gate(1)).toEqual({ status: "dismissed", reason: "low_significance" });
    expect(gate(3, "background")).toEqual({ status: "dismissed", reason: "background" });
    expect(gate(2, "threat", false)).toEqual({ status: "dismissed", reason: "not_energy" });
    expect(gate(0)).toEqual({ status: "dismissed", reason: "not_energy" });
  });

  it("uses the minimum relevance of the configuration", () => {
    expect(decideGate({ relevance: 2, kind: "incident", energySpecific: true }, 3)).toEqual({
      status: "dismissed",
      reason: "low_significance",
    });
  });
});

describe("merge-v1 survivor", () => {
  const row = (id: string, relevance: number | null, sourceCount: number, day: number) => ({
    id,
    relevance,
    sourceCount,
    createdAt: new Date(Date.UTC(2026, 11, day)),
  });

  it("keeps the event with the highest relevance, then the most sources, then the oldest", () => {
    expect(pickSurvivor([row("a", 2, 5, 1), row("b", 3, 1, 2)])?.id).toBe("b");
    expect(pickSurvivor([row("a", 2, 1, 1), row("b", 2, 4, 2)])?.id).toBe("b");
    expect(pickSurvivor([row("b", 2, 1, 2), row("a", 2, 1, 1)])?.id).toBe("a");
    expect(pickSurvivor([])).toBeUndefined();
  });
});

describe("evidence-v1", () => {
  const doc = (publisher: string, tier: number, extra: Partial<EvidenceDoc> = {}): EvidenceDoc => ({
    publisher,
    tier,
    isSyndicatedCopy: false,
    isSocial: false,
    polarity: "assert",
    ...extra,
  });

  it("confirms an event that an official source published", () => {
    const result = assessEvidence([doc("creg.be", 1)]);
    expect(result.status).toBe("confirmed");
    expect(result.sourceCount).toBe(1);
    expect(result.explanation.bestTier).toBe(1);
  });

  it("corroborates with two independent publishers", () => {
    const result = assessEvidence([doc("a.example", 3), doc("b.example", 3)]);
    expect(result.status).toBe("corroborated");
    expect(result.sourceCount).toBe(2);
  });

  it("does not count a syndicated copy or a social post", () => {
    const result = assessEvidence([
      doc("a.example", 3),
      doc("b.example", 3, { isSyndicatedCopy: true }),
      doc("c.example", 3, { isSyndicatedCopy: true }),
      doc("reddit.com", 3, { isSocial: true }),
    ]);
    expect(result.status).toBe("unverified");
    expect(result.sourceCount).toBe(1);
    expect(result.explanation.syndicatedCopies).toBe(2);
    expect(result.explanation.socialPosts).toBe(1);
  });

  it("marks an event as disputed when one publisher denies what another reports", () => {
    expect(titlePolarity("Operator denies report of sabotage at substation")).toBe("deny");
    expect(titlePolarity("Sabotage at substation")).toBe("assert");
    const result = assessEvidence([doc("a.example", 2), doc("b.example", 2, { polarity: "deny" })]);
    expect(result.status).toBe("disputed");
  });

  it("gives a confidence between 0 and 1 that grows with independent publishers", () => {
    const one = assessEvidence([doc("a.example", 3)]);
    const three = assessEvidence([doc("a.example", 3), doc("b.example", 3), doc("c.example", 3)]);
    expect(one.confidence).toBeGreaterThan(0);
    expect(three.confidence).toBeGreaterThan(one.confidence);
    expect(three.confidence).toBeLessThanOrEqual(1);
  });
});

describe("cluster-v2 join rule", () => {
  const thresholds = { joinThreshold: 0.72, strongThreshold: 0.86 };
  const candidate = (eventId: string, similarity: number, extra: Partial<JoinCandidate> = {}) => ({
    eventId,
    similarity,
    isCopy: false,
    sharesPlace: false,
    ...extra,
  });

  it("joins on a strong similarity alone", () => {
    expect(decideJoin([candidate("e1", 0.9)], thresholds)).toMatchObject({
      eventId: "e1",
      reason: "strong_similarity",
    });
  });

  it("needs one more signal between the two thresholds", () => {
    expect(decideJoin([candidate("e1", 0.8)], thresholds)).toBeNull();
    expect(decideJoin([candidate("e1", 0.8, { sharesPlace: true })], thresholds)?.reason).toBe(
      "shared_place",
    );
    expect(decideJoin([candidate("e1", 0.8, { isCopy: true })], thresholds)?.reason).toBe(
      "syndicated_copy",
    );
  });

  it("never joins below the join threshold and prefers the closest event that qualifies", () => {
    expect(decideJoin([candidate("e1", 0.6, { isCopy: true })], thresholds)).toBeNull();
    const joined = decideJoin(
      [
        candidate("far", 0.75, { sharesPlace: true }),
        candidate("near", 0.8),
        candidate("best", 0.95),
      ],
      thresholds,
    );
    expect(joined?.eventId).toBe("best");
  });
});
