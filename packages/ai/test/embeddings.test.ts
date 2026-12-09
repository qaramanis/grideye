import { describe, expect, it } from "vitest";
import {
  EMBED_ROLE_PROMPTS,
  EmbeddingsError,
  cosineSimilarity,
  createEmbeddingsClient,
  createEmbeddingsClientFromEnv,
  embeddingModelTag,
  l2Normalize,
  prepareEmbedText,
} from "../src/index";

interface EmbedRequestBody {
  model: string;
  input: string[];
  dimensions: number;
  truncate: boolean;
}

/** A fake Ollama /api/embed. Each answer vector is [index + 1, 1, 0, ...] (not unit length). */
function fakeOllama(
  options: { dimensions?: number; vectorCount?: (inputs: number) => number } = {},
) {
  const requests: { url: string; body: EmbedRequestBody }[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body)) as EmbedRequestBody;
    requests.push({ url: String(input), body });
    const dims = options.dimensions ?? body.dimensions;
    const count = options.vectorCount ? options.vectorCount(body.input.length) : body.input.length;
    const embeddings = Array.from({ length: count }, (_, i) =>
      Array.from({ length: dims }, (_, d) => (d === 0 ? i + 1 : d === 1 ? 1 : 0)),
    );
    return Response.json({ model: body.model, embeddings });
  };
  return { fetchFn, requests };
}

const MODEL = "voyage-4-nano:q8_0";

describe("prepareEmbedText", () => {
  it("puts the role prompt before the text", () => {
    expect(prepareEmbedText("Ventilus permit", "document")).toBe(
      `${EMBED_ROLE_PROMPTS.document}Ventilus permit`,
    );
    expect(prepareEmbedText("Ventilus permit", "query")).toBe(
      `${EMBED_ROLE_PROMPTS.query}Ventilus permit`,
    );
  });

  it("normalizes NFD text to NFC", () => {
    const nfd = "Liège"; // "Liège" with a combining grave accent
    expect(nfd).not.toBe(nfd.normalize("NFC"));
    expect(prepareEmbedText(nfd, "document")).toBe(`${EMBED_ROLE_PROMPTS.document}Liège`);
  });

  it("rejects an empty text", () => {
    expect(() => prepareEmbedText("  \n ", "document")).toThrow(EmbeddingsError);
  });
});

describe("vector helpers", () => {
  it("l2Normalize gives length 1", () => {
    expect(l2Normalize([3, 4])).toEqual([0.6, 0.8]);
  });

  it("l2Normalize rejects a zero vector and NaN", () => {
    expect(() => l2Normalize([0, 0])).toThrow(RangeError);
    expect(() => l2Normalize([1, Number.NaN])).toThrow(RangeError);
  });

  it("cosineSimilarity", () => {
    expect(cosineSimilarity([1, 0], [2, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 5])).toBeCloseTo(0);
    expect(() => cosineSimilarity([1, 0], [1, 0, 0])).toThrow(RangeError);
  });
});

describe("createEmbeddingsClient", () => {
  it("sends the model, 1024 dimensions and the prepared texts", async () => {
    const { fetchFn, requests } = fakeOllama();
    const client = createEmbeddingsClient({
      url: "http://embed:11434/",
      model: MODEL,
      fetch: fetchFn,
    });

    const vectors = await client.embed(["Liège substation"], "document");

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("http://embed:11434/api/embed");
    expect(requests[0]?.body).toEqual({
      model: MODEL,
      input: [`${EMBED_ROLE_PROMPTS.document}Liège substation`],
      dimensions: 1024,
      truncate: true,
    });
    expect(vectors).toHaveLength(1);
    expect(vectors[0]).toHaveLength(1024);
  });

  it("splits 70 texts into batches of 32, 32 and 6, and keeps the order", async () => {
    const { fetchFn, requests } = fakeOllama({ dimensions: 2 });
    const client = createEmbeddingsClient({
      url: "http://embed",
      model: MODEL,
      dimensions: 2,
      fetch: fetchFn,
    });
    const texts = Array.from({ length: 70 }, (_, i) => `text ${i}`);

    const vectors = await client.embed(texts, "document");

    expect(requests.map((r) => r.body.input.length)).toEqual([32, 32, 6]);
    expect(requests[2]?.body.input[5]).toBe(`${EMBED_ROLE_PROMPTS.document}text 69`);
    expect(vectors).toHaveLength(70);
    // Vector i of each batch is [i + 1, 1] before normalization.
    expect(vectors[33]).toEqual(l2Normalize([2, 1]));
  });

  it("normalizes each vector to length 1", async () => {
    const { fetchFn } = fakeOllama({ dimensions: 2 });
    const client = createEmbeddingsClient({
      url: "http://embed",
      model: MODEL,
      dimensions: 2,
      fetch: fetchFn,
    });

    const vector = await client.embedOne("x", "query");

    expect(Math.hypot(...vector)).toBeCloseTo(1, 12);
  });

  it("does not call the service for an empty list", async () => {
    const { fetchFn, requests } = fakeOllama();
    const client = createEmbeddingsClient({ url: "http://embed", model: MODEL, fetch: fetchFn });

    expect(await client.embed([], "document")).toEqual([]);
    expect(requests).toHaveLength(0);
  });

  it("gives the embedding_model tag", () => {
    const client = createEmbeddingsClient({ url: "http://embed", model: MODEL });
    expect(client.modelTag).toBe("voyage-4-nano:q8_0@1024");
    expect(embeddingModelTag(MODEL, 256)).toBe("voyage-4-nano:q8_0@256");
  });

  it("rejects an answer with the wrong number of vectors", async () => {
    const { fetchFn } = fakeOllama({ vectorCount: (n) => n - 1 });
    const client = createEmbeddingsClient({ url: "http://embed", model: MODEL, fetch: fetchFn });

    await expect(client.embed(["a", "b"], "document")).rejects.toThrow(/1 vectors for 2 texts/);
  });

  it("rejects an answer with the wrong dimensions", async () => {
    const { fetchFn } = fakeOllama({ dimensions: 768 });
    const client = createEmbeddingsClient({ url: "http://embed", model: MODEL, fetch: fetchFn });

    await expect(client.embed(["a"], "document")).rejects.toThrow(/768 dimensions, not 1024/);
  });

  it("gives the HTTP status and the Ollama error text", async () => {
    const fetchFn: typeof fetch = async () =>
      Response.json({ error: `model "${MODEL}" not found, try pulling it first` }, { status: 404 });
    const client = createEmbeddingsClient({ url: "http://embed", model: MODEL, fetch: fetchFn });

    const error = await client.embed(["a"], "document").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(EmbeddingsError);
    expect((error as EmbeddingsError).status).toBe(404);
    expect((error as EmbeddingsError).message).toMatch(/HTTP 404: model .* not found/);
  });

  it("wraps a network failure", async () => {
    const fetchFn: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };
    const client = createEmbeddingsClient({ url: "http://embed", model: MODEL, fetch: fetchFn });

    const error = await client.embed(["a"], "document").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(EmbeddingsError);
    expect((error as EmbeddingsError).status).toBeUndefined();
    expect((error as EmbeddingsError).cause).toBeInstanceOf(TypeError);
  });

  it("rejects a body that is not an Ollama answer", async () => {
    const fetchFn: typeof fetch = async () => Response.json({ embedding: [1, 2] });
    const client = createEmbeddingsClient({ url: "http://embed", model: MODEL, fetch: fetchFn });

    await expect(client.embed(["a"], "document")).rejects.toThrow(/unexpected body/);
  });
});

describe("createEmbeddingsClientFromEnv", () => {
  it("uses the defaults of embeddingsEnvSchema", () => {
    const client = createEmbeddingsClientFromEnv({});
    expect(client.model).toBe(MODEL);
    expect(client.modelTag).toBe("voyage-4-nano:q8_0@1024");
  });

  it("rejects an invalid EMBED_URL", () => {
    expect(() => createEmbeddingsClientFromEnv({ EMBED_URL: "not a url" })).toThrow(/EMBED_URL/);
  });
});
