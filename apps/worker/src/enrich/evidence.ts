// Evidence status of an event `evidence-v1` (CLAUDE.md §11, TASKS.md T2.7). The rules are ported from
// troullos `intel/scoring.py`. Code calculates every value, and stores the explanation next to it.
//
// Status rules, first match wins:
//   disputed      one independent source denies what another one reports
//   confirmed     an independent tier-1 official source reports it
//   corroborated  two or more independent publishers report it
//   unverified    all other cases
// A syndicated copy never corroborates. A social post never corroborates. Two articles of one publisher
// count one time.
import type { EvidenceStatus } from "@grideye/shared";
import { EVIDENCE } from "../config";

export type Polarity = "assert" | "deny";

export interface EvidenceDoc {
  /** The publisher: the host of the article URL. */
  publisher: string;
  /** Tier of the source row: 1 official, 2 established media and trade press, 3 aggregator or unknown. */
  tier: number;
  /** true: a syndicated copy of another article of the event. */
  isSyndicatedCopy: boolean;
  /** true: a social post. */
  isSocial: boolean;
  polarity: Polarity;
}

export interface EvidenceResult {
  status: EvidenceStatus;
  /** 0–1: how well the sources support the event. Not a probability. */
  confidence: number;
  /** Independent publishers. */
  sourceCount: number;
  explanation: {
    version: typeof EVIDENCE.version;
    rule: string;
    independentPublishers: string[];
    bestTier: number | null;
    syndicatedCopies: number;
    socialPosts: number;
    denials: number;
    steps: Array<{ name: string; value: number; reason: string }>;
  };
}

// Words that say that a report is not true (EN, NL, FR, DE). Initial list.
const DENIAL = new RegExp(
  [
    "\\bden(y|ies|ied)\\b",
    "\\bhoax\\b",
    "false alarm",
    "\\bfake news\\b",
    "\\bdebunk",
    "no evidence of",
    "\\bontken",
    "vals alarm",
    "\\bd[ée]ment",
    "fausse alerte",
    "\\bdementier",
    "\\bfehlalarm",
    "\\bfalschmeldung",
  ].join("|"),
  "iu",
);

/** "deny" when a title says that a report is not true, else "assert". */
export function titlePolarity(title: string): Polarity {
  return DENIAL.test(title) ? "deny" : "assert";
}

const round2 = (value: number) => Math.round(value * 100) / 100;

export function assessEvidence(docs: readonly EvidenceDoc[]): EvidenceResult {
  // One entry for each independent publisher: its best tier, and what it says.
  const independent = new Map<string, { tier: number; denies: boolean; asserts: boolean }>();
  let syndicatedCopies = 0;
  let socialPosts = 0;
  for (const doc of docs) {
    if (doc.isSocial) {
      socialPosts += 1;
      continue;
    }
    if (doc.isSyndicatedCopy) {
      syndicatedCopies += 1;
      continue;
    }
    const key = doc.publisher.toLowerCase();
    const entry = independent.get(key) ?? { tier: doc.tier, denies: false, asserts: false };
    entry.tier = Math.min(entry.tier, doc.tier);
    if (doc.polarity === "deny") entry.denies = true;
    else entry.asserts = true;
    independent.set(key, entry);
  }

  const publishers = [...independent.keys()].sort();
  const count = publishers.length;
  const entries = [...independent.values()];
  const bestTier = count > 0 ? Math.min(...entries.map((entry) => entry.tier)) : null;
  const denials = entries.filter((entry) => entry.denies).length;
  const disputed = denials > 0 && entries.some((entry) => entry.asserts);
  const hasOfficial = entries.some((entry) => entry.tier === 1);

  const steps: EvidenceResult["explanation"]["steps"] = [];
  let confidence = EVIDENCE.tierConfidence[bestTier ?? 3] ?? 0.3;
  steps.push({
    name: "best_source_tier",
    value: confidence,
    reason:
      bestTier === null
        ? "no independent source"
        : `base value for the best independent source, tier ${bestTier}`,
  });
  const extra = Math.min(
    EVIDENCE.corroborationMax,
    EVIDENCE.corroborationStep * Math.max(0, count - 1),
  );
  if (extra > 0) {
    confidence += extra;
    steps.push({
      name: "corroboration",
      value: round2(extra),
      reason: `${count} independent publishers`,
    });
  }
  if (syndicatedCopies > 0) {
    steps.push({
      name: "syndication",
      value: 0,
      reason: `${syndicatedCopies} syndicated copies do not count`,
    });
  }
  if (socialPosts > 0) {
    steps.push({ name: "social", value: 0, reason: `${socialPosts} social posts do not count` });
  }
  if (disputed) {
    confidence -= EVIDENCE.disputedPenalty;
    steps.push({
      name: "dispute",
      value: -EVIDENCE.disputedPenalty,
      reason: `${denials} source(s) deny what another source reports`,
    });
  }
  confidence = round2(Math.max(0.05, Math.min(0.98, confidence)));

  let status: EvidenceStatus;
  let rule: string;
  if (disputed) {
    status = "disputed";
    rule = "sources give claims that conflict";
  } else if (hasOfficial) {
    status = "confirmed";
    rule = "an independent tier-1 official source reports it";
  } else if (count >= 2) {
    status = "corroborated";
    rule = "two or more independent publishers report it";
  } else {
    status = "unverified";
    rule = "one publisher, or only copies and social posts";
  }

  return {
    status,
    confidence,
    sourceCount: count,
    explanation: {
      version: EVIDENCE.version,
      rule,
      independentPublishers: publishers,
      bestTier,
      syndicatedCopies,
      socialPosts,
      denials,
      steps,
    },
  };
}
