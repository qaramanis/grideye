import { describe, expect, it } from "vitest";
import { decideJoin, type JoinCandidate } from "../src/enrich/cluster";
import { assessEvidence, type EvidenceDoc, titlePolarity } from "../src/enrich/evidence";
import { applyAnchor, evaluateRules } from "../src/enrich/prefilter";

describe("prefilter-v1 rules", () => {
  const rule = (title: string, sourceTier = 2, lead: string | null = null) =>
    evaluateRules({ title, lead, sourceTier });

  it("passes a tracked project by its name", () => {
    const signals = rule("Court hears appeal against Ventilus power line");
    expect(signals.passed).toBe(true);
    expect(signals.rule).toBe("tracked_name");
    expect(signals.projects.length).toBeGreaterThan(0);
  });

  it("passes a risk category word together with a grid word", () => {
    const signals = rule("Deadly storm rocks Paraguay, massive blackouts in the capital");
    expect(signals.rule).toBe("category_and_grid");
    expect(signals.categories.weather_climate).toBeDefined();
  });

  it("passes a security item with a place in the core scope area", () => {
    const signals = rule(
      "National and farmers protests to bring Brussels to standstill on Thursday",
    );
    expect(signals.rule).toBe("security_in_scope");
    expect(signals.places.some((place) => place.key === "be-brussels")).toBe(true);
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

  it("lets a close anchor pass an article that has one more signal, never a vector alone", () => {
    const anchor = { category: "sabotage_physical" as const, similarity: 0.6 };
    const gridOnly = applyAnchor(rule("Russia hits two power substations"), anchor, 0.43);
    expect(gridOnly).toMatchObject({ passed: true, rule: "anchor_similarity" });
    const noSignal = applyAnchor(rule("Exotic spiders gaining ground"), anchor, 0.43);
    expect(noSignal).toMatchObject({ passed: false, rule: "no_signal" });
    const far = applyAnchor(
      rule("Russia hits two power substations"),
      { ...anchor, similarity: 0.2 },
      0.43,
    );
    expect(far.passed).toBe(false);
    expect(far.anchor?.similarity).toBe(0.2);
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

describe("cluster-v1 join rule", () => {
  const thresholds = { joinThreshold: 0.72, strongThreshold: 0.86 };
  const candidate = (eventId: string, similarity: number, extra: Partial<JoinCandidate> = {}) => ({
    eventId,
    similarity,
    isCopy: false,
    sharesProject: false,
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
        candidate("far", 0.75, { sharesProject: true }),
        candidate("near", 0.8),
        candidate("best", 0.95),
      ],
      thresholds,
    );
    expect(joined?.eventId).toBe("best");
  });
});
