// Topic anchor vectors for the rule pre-filter (TASKS.md T2.0): one short text for each risk category.
// An article that the keyword rules miss can still pass when its vector is close to an anchor.
// The texts are initial values. The anchor texts of TASKS.md T10.5 replace them.
import type { EmbeddingsClient } from "@grideye/ai";
import { RISK_CATEGORIES, RISK_CATEGORY_KEYS, type RiskCategory } from "@grideye/shared";

export interface Anchor {
  category: RiskCategory;
  vector: number[];
}

const GRID_SCOPE =
  "The subject is the electricity grid: power lines, substations, cables and grid projects.";

export function anchorText(category: RiskCategory): string {
  return `${RISK_CATEGORIES[category].label}. ${RISK_CATEGORIES[category].definition} ${GRID_SCOPE}`;
}

/**
 * Returns a function that gives the anchor vectors. It makes them on the first call (11 short texts) and
 * keeps them in memory. A failed call is not kept, so the next call tries again.
 */
export function createAnchorProvider(embeddings: EmbeddingsClient): () => Promise<Anchor[]> {
  let cached: Promise<Anchor[]> | null = null;
  return () => {
    cached ??= embeddings
      // The anchors are the questions, and the articles are the documents that answer them.
      .embed(RISK_CATEGORY_KEYS.map(anchorText), "query")
      .then((vectors) =>
        RISK_CATEGORY_KEYS.map((category, index) => ({ category, vector: vectors[index] ?? [] })),
      )
      .catch((error: unknown) => {
        cached = null;
        throw error;
      });
    return cached;
  };
}
