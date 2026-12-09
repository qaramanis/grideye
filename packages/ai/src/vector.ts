// Small vector helpers for embeddings (CLAUDE.md §6). Code does all arithmetic, never the LLM.

/** Returns a copy of the vector with length 1 (L2 norm). */
export function l2Normalize(vector: readonly number[]): number[] {
  let sumOfSquares = 0;
  for (const value of vector) {
    if (!Number.isFinite(value)) {
      throw new RangeError("The vector contains a value that is not a finite number.");
    }
    sumOfSquares += value * value;
  }
  const norm = Math.sqrt(sumOfSquares);
  if (norm === 0) {
    throw new RangeError("A zero vector has no direction, so it cannot be normalized.");
  }
  return vector.map((value) => value / norm);
}

/** Cosine similarity of two vectors of the same length: 1 = same direction, 0 = unrelated. */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) {
    throw new RangeError(`The vectors have different lengths (${a.length} and ${b.length}).`);
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [index, x] of a.entries()) {
    const y = b[index] ?? 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) {
    throw new RangeError("The cosine similarity of a zero vector is not defined.");
  }
  return dot / Math.sqrt(normA * normB);
}
