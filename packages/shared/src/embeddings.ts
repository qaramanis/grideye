/**
 * Size of every stored embedding vector (CLAUDE.md §6): voyage-4-nano with `dimensions: 1024`.
 * The `vector(1024)` columns in packages/db and the embeddings client in packages/ai use this value.
 * A change needs a migration and new vectors for all rows.
 */
export const EMBEDDING_DIMENSIONS = 1024;
