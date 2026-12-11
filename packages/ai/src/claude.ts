// The Claude client (CLAUDE.md §6). Only the official SDK. One function makes one request with a
// structured output, and returns what happened as a value: the caller always gets the stop reason and
// the token usage, also for a refusal or a cut output.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import type { LlmTokenUsage } from "./store";

export type LlmEffort = "low" | "medium" | "high" | "xhigh" | "max";

/** The beta that lets the API try a declined request again on the model that Anthropic recommends. */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export interface StructuredRequest<Schema extends z.ZodType> {
  model: string;
  effort: LlmEffort;
  maxTokens: number;
  /** The fixed part of the prompt. It gets the cache breakpoint: put nothing that changes in it. */
  system: string;
  /** The part that changes. */
  user: string;
  schema: Schema;
}

export type StructuredResult<T> =
  | { status: "ok"; output: T; usage: LlmTokenUsage; stopReason: string; servedBy: string }
  /** A safety classifier declined the request, also on the fallback model. */
  | { status: "refused"; category: string | null; usage: LlmTokenUsage; stopReason: "refusal" }
  /** The output reached `max_tokens` before it was complete. */
  | { status: "truncated"; usage: LlmTokenUsage; stopReason: "max_tokens" }
  /** The output did not match the schema. */
  | { status: "invalid"; usage: LlmTokenUsage; stopReason: string | null; detail: string };

export type LlmErrorKind =
  "auth" | "bad_request" | "rate_limit" | "overloaded" | "connection" | "api";

/** A request that got no answer from the model. `retriable` says if a later try can work. */
export class LlmError extends Error {
  override readonly name = "LlmError";
  constructor(
    readonly kind: LlmErrorKind,
    readonly retriable: boolean,
    message: string,
    options: { cause?: unknown } = {},
  ) {
    super(message, options);
  }
}

export interface ClaudeClient {
  structured<Schema extends z.ZodType>(
    request: StructuredRequest<Schema>,
  ): Promise<StructuredResult<z.infer<Schema>>>;
}

export function toUsage(usage: Anthropic.Beta.BetaUsage): LlmTokenUsage {
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
  };
}

export function toLlmError(error: unknown): LlmError {
  // The most specific classes first. The SDK already tried a retriable error again (maxRetries).
  if (
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError
  ) {
    return new LlmError("auth", false, "The API refused the credentials.", { cause: error });
  }
  if (error instanceof Anthropic.BadRequestError) {
    return new LlmError("bad_request", false, `The API refused the request: ${error.message}`, {
      cause: error,
    });
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new LlmError("rate_limit", true, "The API rate limit was reached.", { cause: error });
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new LlmError("connection", true, "No connection to the API.", { cause: error });
  }
  if (error instanceof Anthropic.InternalServerError) {
    return new LlmError("overloaded", true, `The API had an error (HTTP ${error.status}).`, {
      cause: error,
    });
  }
  if (error instanceof Anthropic.APIError) {
    return new LlmError("api", false, `The API returned HTTP ${error.status}.`, { cause: error });
  }
  return new LlmError("api", false, error instanceof Error ? error.message : "unknown error", {
    cause: error,
  });
}

export function createClaudeClient(options: {
  apiKey: string;
  /** A client for tests. */
  client?: Anthropic;
}): ClaudeClient {
  const client = options.client ?? new Anthropic({ apiKey: options.apiKey, maxRetries: 2 });

  return {
    async structured(request) {
      const format = betaZodOutputFormat(request.schema);
      let message: Anthropic.Beta.BetaMessage;
      try {
        // `create` with the Zod output format, not `parse`: `parse` throws when the text is not valid
        // JSON (a cut or declined output), and then the stop reason and the token usage are lost.
        // The text is parsed below with the same format object, after the stop-reason check.
        message = await client.beta.messages.create({
          model: request.model,
          max_tokens: request.maxTokens,
          // No `thinking`, `temperature` or `budget_tokens`: the current models refuse them or run
          // adaptive thinking by default. The effort controls the depth.
          output_config: { effort: request.effort, format },
          // A declined request runs again on the model that Anthropic recommends for that category.
          betas: [FALLBACK_BETA],
          fallbacks: "default",
          system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
          messages: [{ role: "user", content: request.user }],
        });
      } catch (error) {
        throw toLlmError(error);
      }

      const usage = toUsage(message.usage);
      // Always the stop reason first, then the content.
      if (message.stop_reason === "refusal") {
        return {
          status: "refused",
          category: message.stop_details?.category ?? null,
          usage,
          stopReason: "refusal",
        };
      }
      if (message.stop_reason === "max_tokens") {
        return { status: "truncated", usage, stopReason: "max_tokens" };
      }
      const text = message.content.find((block) => block.type === "text")?.text;
      if (text === undefined) {
        return { status: "invalid", usage, stopReason: message.stop_reason, detail: "no text" };
      }
      try {
        return {
          status: "ok",
          output: format.parse(text) as z.infer<typeof request.schema>,
          usage,
          stopReason: message.stop_reason ?? "end_turn",
          servedBy: message.model,
        };
      } catch (error) {
        return {
          status: "invalid",
          usage,
          stopReason: message.stop_reason,
          detail: error instanceof Error ? error.message.slice(0, 300) : "parse error",
        };
      }
    },
  };
}
