// Client for the local `embeddings` service: Ollama with voyage-4-nano (CLAUDE.md §6, TASKS.md T2.4).
// It costs no tokens. Each text gets its role prompt and Unicode NFC normalization before the call,
// and each vector gets L2 normalization after the call.
import { EMBEDDING_DIMENSIONS, embeddingsEnvSchema, parseEnv } from "@grideye/shared";
import { z } from "zod";
import { l2Normalize } from "./vector";

/** Texts in one request to the service. */
export const EMBED_BATCH_SIZE = 32;

/** Time limit for one request. The first request also loads the model (about 1 s). */
export const EMBED_TIMEOUT_MS = 60_000;

/**
 * Role prompts of the voyage-4 models. A query and a document get different prompts, so
 * a query vector finds the documents that answer it.
 */
export const EMBED_ROLE_PROMPTS = {
  query: "Represent the query for retrieving supporting documents: ",
  document: "Represent the document for retrieval: ",
} as const;

export type EmbedRole = keyof typeof EMBED_ROLE_PROMPTS;

export class EmbeddingsError extends Error {
  override readonly name = "EmbeddingsError";
  /** HTTP status of the service, when it answered. */
  readonly status: number | undefined;

  constructor(message: string, options: { status?: number; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.status = options.status;
  }
}

/**
 * The value for the `embedding_model` column, for example `voyage-4-nano:q8_0@1024`.
 * Never put vectors with two different tags in one column.
 */
export function embeddingModelTag(
  model: string,
  dimensions: number = EMBEDDING_DIMENSIONS,
): string {
  return `${model}@${dimensions}`;
}

/**
 * Prepares one input text: Unicode NFC, then the role prompt.
 * llama.cpp does not normalize Unicode, and NFD text gives a different vector (model card).
 */
export function prepareEmbedText(text: string, role: EmbedRole): string {
  const normalized = text.normalize("NFC").trim();
  if (normalized.length === 0) {
    throw new EmbeddingsError(
      "An input text is empty. Do not send empty texts to the embeddings service.",
    );
  }
  return EMBED_ROLE_PROMPTS[role] + normalized;
}

// Ollama POST /api/embed answer. Other fields (durations, token count) are not used.
const embedResponseSchema = z.object({
  model: z.string(),
  embeddings: z.array(z.array(z.number())),
});

export interface EmbeddingsClientOptions {
  /** Base URL of the service, for example http://127.0.0.1:11435 (EMBED_URL). */
  url: string;
  /** Ollama model name, for example voyage-4-nano:q8_0 (EMBED_MODEL). */
  model: string;
  dimensions?: number;
  batchSize?: number;
  timeoutMs?: number;
  /** For tests. Default: the global fetch. */
  fetch?: typeof fetch;
}

export interface EmbeddingsClient {
  readonly model: string;
  readonly dimensions: number;
  /** The value for the `embedding_model` column. */
  readonly modelTag: string;
  /** Returns one unit-length vector for each text, in the same order as the texts. */
  embed(texts: readonly string[], role: EmbedRole): Promise<number[][]>;
  embedOne(text: string, role: EmbedRole): Promise<number[]>;
}

export function createEmbeddingsClient(options: EmbeddingsClientOptions): EmbeddingsClient {
  const model = options.model;
  const dimensions = options.dimensions ?? EMBEDDING_DIMENSIONS;
  const batchSize = options.batchSize ?? EMBED_BATCH_SIZE;
  const timeoutMs = options.timeoutMs ?? EMBED_TIMEOUT_MS;
  const fetchFn = options.fetch ?? fetch;
  const endpoint = `${options.url.replace(/\/+$/, "")}/api/embed`;

  if (!Number.isInteger(dimensions) || dimensions < 1) {
    throw new RangeError("dimensions must be a positive integer.");
  }
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new RangeError("batchSize must be a positive integer.");
  }

  async function embedBatch(inputs: string[]): Promise<number[][]> {
    let response: Response;
    try {
      response = await fetchFn(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // truncate: Ollama cuts an input that is longer than num_ctx (EMBED_NUM_CTX) instead of failing.
        body: JSON.stringify({ model, input: inputs, dimensions, truncate: true }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new EmbeddingsError(`The embeddings service at ${endpoint} did not answer.`, {
        cause: error,
      });
    }

    if (!response.ok) {
      const detail = await readErrorDetail(response);
      throw new EmbeddingsError(
        `The embeddings service returned HTTP ${response.status}: ${detail}`,
        {
          status: response.status,
        },
      );
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      throw new EmbeddingsError("The embeddings service returned a body that is not JSON.", {
        cause: error,
      });
    }
    const parsed = embedResponseSchema.safeParse(body);
    if (!parsed.success) {
      throw new EmbeddingsError("The embeddings service returned an unexpected body.", {
        cause: parsed.error,
      });
    }

    const { embeddings } = parsed.data;
    if (embeddings.length !== inputs.length) {
      throw new EmbeddingsError(
        `The embeddings service returned ${embeddings.length} vectors for ${inputs.length} texts.`,
      );
    }
    return embeddings.map((vector) => {
      if (vector.length !== dimensions) {
        throw new EmbeddingsError(
          `The embeddings service returned a vector with ${vector.length} dimensions, not ${dimensions}.`,
        );
      }
      return l2Normalize(vector);
    });
  }

  async function embed(texts: readonly string[], role: EmbedRole): Promise<number[][]> {
    const inputs = texts.map((text) => prepareEmbedText(text, role));
    const vectors: number[][] = [];
    // One batch after the other: the local service uses all CPU cores for each batch.
    for (let start = 0; start < inputs.length; start += batchSize) {
      vectors.push(...(await embedBatch(inputs.slice(start, start + batchSize))));
    }
    return vectors;
  }

  async function embedOne(text: string, role: EmbedRole): Promise<number[]> {
    const [vector] = await embed([text], role);
    if (!vector) {
      throw new EmbeddingsError("The embeddings service returned no vector.");
    }
    return vector;
  }

  return {
    model,
    dimensions,
    modelTag: embeddingModelTag(model, dimensions),
    embed,
    embedOne,
  };
}

/** Makes a client from EMBED_URL and EMBED_MODEL. Throws when the environment is not valid. */
export function createEmbeddingsClientFromEnv(
  source: Record<string, string | undefined> = process.env,
  options: Omit<EmbeddingsClientOptions, "url" | "model"> = {},
): EmbeddingsClient {
  const env = parseEnv(embeddingsEnvSchema, source);
  return createEmbeddingsClient({ ...options, url: env.EMBED_URL, model: env.EMBED_MODEL });
}

/** Reads the `error` field of an Ollama error answer. The text never contains the input texts. */
async function readErrorDetail(response: Response): Promise<string> {
  try {
    const text = await response.text();
    const parsed = z.object({ error: z.string() }).safeParse(JSON.parse(text));
    return (parsed.success ? parsed.data.error : text).slice(0, 300) || response.statusText;
  } catch {
    return response.statusText || "no detail";
  }
}
