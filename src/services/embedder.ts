import { GoogleGenAI, type EmbedContentConfig } from "@google/genai";
import type { PreprintPaper, SeedPaper } from "../types.js";

/** Default Google GenAI embedding model. */
export const DEFAULT_EMBEDDING_MODEL = "gemini-embedding-2";

/** Default number of papers embedded per API request. */
export const DEFAULT_EMBEDDING_BATCH_SIZE = 20;

/** Maximum allowed number of papers per API request. */
export const MAX_EMBEDDING_BATCH_SIZE = 20;

/** Free-tier tokens-per-minute threshold used for rolling-window monitoring. */
export const FREE_TIER_TPM_LIMIT = 30_000;

/** Default proactive client-side pacing cap (papers per rolling 60s window). */
export const DEFAULT_MAX_PAPERS_PER_MINUTE = 100;

/** Default output embedding dimensionality. */
const DEFAULT_OUTPUT_DIMENSIONALITY = 3072;

/** Initial backoff delay in milliseconds when retryDelay is absent. */
const BASE_RATE_LIMIT_WAIT_MS = 15_000;

/** Maximum fallback backoff delay in milliseconds when retryDelay is absent. */
const MAX_RATE_LIMIT_WAIT_MS = 60_000;

/** Safety buffer added after a rolling 60s pacing window expires. */
const PACING_BUFFER_MS = 1_000;

/** Safety buffer added to a server-supplied RetryInfo.retryDelay. */
const RETRY_DELAY_BUFFER_MS = 1_000;

/** Maximum delay honored from a server-supplied RetryInfo.retryDelay (including buffer). */
const MAX_RETRY_DELAY_MS = 65_000;

/** Maximum number of attempts per batch before throwing. */
const MAX_RETRIES = 5;

/** Rolling window duration (1 minute) for pacing and TPM estimation. */
const TPM_WINDOW_MS = 60_000;

/** An entry in the rolling 60-second pacing and TPM estimation window. */
export interface TpmWindowEntry {
  timestamp: number;
  tokens: number;
  papers: number;
}

/** Options controlling batched embedding execution and testing hooks. */
export interface EmbedOptions {
  model?: string;
  batchSize?: number;
  outputDimensionality?: number;
  maxPapersPerMinute?: number;
  verbose?: boolean;
  tpmLimit?: number;
  tpmWindow?: TpmWindowEntry[];
  onProgress?: (completed: number, total: number) => void;
  client?: GoogleGenAI;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
}

/** Summary statistics returned from {@link embedPapers}. */
export interface EmbedStats {
  model: string;
  batchSize: number;
  totalPapers: number;
  embeddedPapers: number;
  skippedPapers: number;
  batchCount: number;
  estimatedTotalTokens: number;
  peakEstimatedTpm: number;
  crossedTpmEstimate: boolean;
  rateLimitHits: number;
  rpmRateLimitHits: number;
  tpmRateLimitHits: number;
  totalPacingWaitMs: number;
  totalRateLimitWaitMs: number;
}

/**
 * Default sleep helper.
 * @param ms - Duration to sleep in milliseconds.
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Prunes entries older than or equal to the 60-second rolling window.
 */
function pruneWindow(window: TpmWindowEntry[], now: number): void {
  while (window.length > 0 && now - window[0].timestamp >= TPM_WINDOW_MS) {
    window.shift();
  }
}

/**
 * Estimates the token count of a text string (~4 characters per token).
 * @param text - Input text to estimate.
 * @returns Estimated token count.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Checks if an error represents a rate limit or quota exhaustion error.
 * @param error - The error to inspect.
 * @returns True if the error indicates rate limiting.
 */
export function isRateLimitError(error: unknown): boolean {
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    (error as { status?: unknown }).status === 429
  ) {
    return true;
  }
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    return (
      message.includes("quota") ||
      message.includes("rate-limit") ||
      message.includes("rate limit") ||
      message.includes("429") ||
      message.includes("resource_exhausted")
    );
  }
  return false;
}

/**
 * Parses Google's `RetryInfo.retryDelay` (or `"retry in Xs"` text) into milliseconds.
 * Returns `null` if no retry delay hint is present.
 */
export function parseRetryDelayMs(error: unknown): number | null {
  if (!(error instanceof Error) || !error.message) {
    return null;
  }
  const message = error.message;

  try {
    const parsed = JSON.parse(message) as {
      error?: { details?: unknown };
    };
    const details = parsed?.error?.details;
    if (Array.isArray(details)) {
      for (const detail of details) {
        if (
          typeof detail === "object" &&
          detail !== null &&
          "retryDelay" in detail &&
          typeof (detail as { retryDelay?: unknown }).retryDelay === "string"
        ) {
          const match = /^(\d+(?:\.\d+)?)s$/i.exec(
            (detail as { retryDelay: string }).retryDelay.trim()
          );
          if (match) {
            return Math.ceil(parseFloat(match[1]) * 1000);
          }
        }
      }
    }
  } catch {
    // Non-JSON error message; fall through to regex parsing.
  }

  const jsonMatch = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i.exec(message);
  if (jsonMatch) {
    return Math.ceil(parseFloat(jsonMatch[1]) * 1000);
  }

  const textMatch = /retry in\s+(\d+(?:\.\d+)?)s/i.exec(message);
  if (textMatch) {
    return Math.ceil(parseFloat(textMatch[1]) * 1000);
  }

  return null;
}

/**
 * Classifies a rate-limit error as `"tpm"`, `"rpm"`, or `"other"` using
 * structured `quotaMetric` fields when available, falling back to message text.
 */
export function classifyRateLimitError(
  error: unknown
): "tpm" | "rpm" | "other" {
  if (!(error instanceof Error) || !error.message) {
    return "other";
  }
  const message = error.message;

  try {
    const parsed = JSON.parse(message) as {
      error?: { details?: unknown };
    };
    const details = parsed?.error?.details;
    if (Array.isArray(details)) {
      const metrics: string[] = [];
      for (const detail of details) {
        if (
          typeof detail === "object" &&
          detail !== null &&
          "violations" in detail &&
          Array.isArray((detail as { violations?: unknown }).violations)
        ) {
          for (const violation of (detail as { violations: unknown[] })
            .violations) {
            if (
              typeof violation === "object" &&
              violation !== null &&
              "quotaMetric" in violation &&
              typeof (violation as { quotaMetric?: unknown }).quotaMetric ===
                "string"
            ) {
              metrics.push(
                (violation as { quotaMetric: string }).quotaMetric.toLowerCase()
              );
            }
          }
        }
      }
      if (metrics.length > 0) {
        const joined = metrics.join(" ");
        if (joined.includes("token") || joined.includes("tpm")) {
          return "tpm";
        }
        if (
          (joined.includes("request") || joined.includes("rpm")) &&
          !joined.includes("day") &&
          !joined.includes("rpd")
        ) {
          return "rpm";
        }
      }
    }
  } catch {
    // Non-JSON error message; fall through to message text matching.
  }

  const lower = message.toLowerCase();
  if (lower.includes("token") || lower.includes("tpm")) {
    return "tpm";
  }
  if (
    (lower.includes("request") || lower.includes("rpm")) &&
    !lower.includes("day") &&
    !lower.includes("rpd")
  ) {
    return "rpm";
  }
  return "other";
}

/**
 * Checks if a rate-limit error appears to be specifically TPM/token-quota related.
 * @param error - The error to inspect.
 * @returns True if the error classifies as `"tpm"`.
 */
export function isTpmRateLimitError(error: unknown): boolean {
  return classifyRateLimitError(error) === "tpm";
}

/**
 * Builds the `EmbedContentConfig` appropriate for the target model.
 * `taskType` is only included for `gemini-embedding-001`, since newer models
 * such as `gemini-embedding-2` do not support it.
 */
export function buildEmbedConfig(
  model: string,
  outputDimensionality: number
): EmbedContentConfig {
  const supportsTaskType =
    model === "gemini-embedding-001" || model === "models/gemini-embedding-001";
  if (supportsTaskType) {
    return {
      outputDimensionality,
      taskType: "CLUSTERING",
    };
  }
  return {
    outputDimensionality,
  };
}

/**
 * Generates embeddings for multiple papers in batches (max 20 papers per request)
 * and stores each vector on its paper object in place.
 * Skips papers that already have a non-empty `embedding` array, reuses a single
 * GoogleGenAI client, paces requests within a rolling 60s paper cap, honors
 * Google's `RetryInfo.retryDelay` on 429s (falling back to exponential backoff),
 * and tracks rolling 60s estimated TPM and RPM/TPM retry counts.
 */
export async function embedPapers(
  papers: (PreprintPaper | SeedPaper)[],
  options: EmbedOptions = {}
): Promise<EmbedStats> {
  const model = options.model ?? DEFAULT_EMBEDDING_MODEL;
  const batchSize = options.batchSize ?? DEFAULT_EMBEDDING_BATCH_SIZE;
  const outputDimensionality =
    options.outputDimensionality ?? DEFAULT_OUTPUT_DIMENSIONALITY;
  const maxPapersPerMinute =
    options.maxPapersPerMinute ?? DEFAULT_MAX_PAPERS_PER_MINUTE;
  const verbose = options.verbose ?? false;
  const tpmLimit = options.tpmLimit ?? FREE_TIER_TPM_LIMIT;
  const sleepFn = options.sleepFn ?? sleep;
  const nowFn = options.nowFn ?? Date.now;
  const tpmWindow = options.tpmWindow ?? [];

  if (
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > MAX_EMBEDDING_BATCH_SIZE
  ) {
    throw new RangeError(
      `Invalid batchSize ${batchSize}: must be an integer between 1 and ${MAX_EMBEDDING_BATCH_SIZE}.`
    );
  }

  if (!Number.isFinite(maxPapersPerMinute) || maxPapersPerMinute < 0) {
    throw new RangeError(
      `Invalid maxPapersPerMinute ${maxPapersPerMinute}: must be a finite number >= 0.`
    );
  }

  const papersToEmbed = papers.filter(
    (paper) => !Array.isArray(paper.embedding) || paper.embedding.length === 0
  );
  const skippedPapers = papers.length - papersToEmbed.length;

  const stats: EmbedStats = {
    model,
    batchSize,
    totalPapers: papers.length,
    embeddedPapers: 0,
    skippedPapers,
    batchCount: 0,
    estimatedTotalTokens: 0,
    peakEstimatedTpm: 0,
    crossedTpmEstimate: false,
    rateLimitHits: 0,
    rpmRateLimitHits: 0,
    tpmRateLimitHits: 0,
    totalPacingWaitMs: 0,
    totalRateLimitWaitMs: 0,
  };

  if (papersToEmbed.length === 0) {
    options.onProgress?.(papers.length, papers.length);
    return stats;
  }

  let genai: GoogleGenAI;
  if (options.client) {
    genai = options.client;
  } else {
    const apiKey = process.env.GENAI_API_KEY;
    if (!apiKey) {
      throw new Error("GENAI_API_KEY environment variable is not set.");
    }
    genai = new GoogleGenAI({ apiKey });
  }

  const config = buildEmbedConfig(model, outputDimensionality);

  for (let start = 0; start < papersToEmbed.length; start += batchSize) {
    const batch = papersToEmbed.slice(start, start + batchSize);
    const batchIndex = Math.floor(start / batchSize) + 1;
    const texts = batch.map((paper) => `${paper.title}\n\n${paper.abstract}`);
    const batchEstimatedTokens = texts.reduce(
      (sum, text) => sum + estimateTokens(text),
      0
    );

    if (maxPapersPerMinute > 0) {
      let now = nowFn();
      pruneWindow(tpmWindow, now);
      let windowPapers = tpmWindow.reduce((sum, e) => sum + e.papers, 0);
      while (
        tpmWindow.length > 0 &&
        windowPapers + batch.length > maxPapersPerMinute
      ) {
        const waitMs = Math.max(
          0,
          tpmWindow[0].timestamp + TPM_WINDOW_MS - now + PACING_BUFFER_MS
        );
        if (waitMs > 0) {
          if (verbose) {
            console.log(
              `Pacing before batch ${batchIndex}: ${windowPapers}/${maxPapersPerMinute} papers in last 60s, waiting ${Math.ceil(waitMs / 1000)}s...`
            );
          }
          stats.totalPacingWaitMs += waitMs;
          await sleepFn(waitMs);
        }
        now = nowFn();
        pruneWindow(tpmWindow, now);
        windowPapers = tpmWindow.reduce((sum, e) => sum + e.papers, 0);
        if (waitMs === 0) break;
      }
    }

    if (verbose) {
      console.log(
        `Embedding batch ${batchIndex} (${batch.length} paper(s), ~${batchEstimatedTokens} est. tokens) with ${model}...`
      );
    }

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const response = await genai.models.embedContent({
          model,
          contents: texts,
          config,
        });

        if (
          !Array.isArray(response.embeddings) ||
          response.embeddings.length !== batch.length
        ) {
          throw new Error(
            `Unexpected embedding response for batch ${batchIndex}: expected ${batch.length} embeddings, got ${response.embeddings?.length ?? 0}.`
          );
        }

        for (let i = 0; i < batch.length; i++) {
          const values = response.embeddings[i]?.values;
          if (!Array.isArray(values) || values.length === 0) {
            throw new Error(
              `Missing embedding values at index ${i} in batch ${batchIndex} for paper: ${batch[i].title}`
            );
          }
          batch[i].embedding = values;
        }

        const now = nowFn();
        tpmWindow.push({
          timestamp: now,
          tokens: batchEstimatedTokens,
          papers: batch.length,
        });
        pruneWindow(tpmWindow, now);
        const windowTokens = tpmWindow.reduce(
          (sum, entry) => sum + entry.tokens,
          0
        );

        stats.estimatedTotalTokens += batchEstimatedTokens;
        stats.peakEstimatedTpm = Math.max(stats.peakEstimatedTpm, windowTokens);
        stats.crossedTpmEstimate = stats.peakEstimatedTpm > tpmLimit;
        stats.embeddedPapers += batch.length;
        stats.batchCount += 1;

        options.onProgress?.(skippedPapers + stats.embeddedPapers, papers.length);
        break;
      } catch (error) {
        if (isRateLimitError(error)) {
          stats.rateLimitHits += 1;
          const kind = classifyRateLimitError(error);
          if (kind === "tpm") {
            stats.tpmRateLimitHits += 1;
          } else if (kind === "rpm") {
            stats.rpmRateLimitHits += 1;
          }
          if (attempt === MAX_RETRIES) {
            const detail =
              error instanceof Error ? error.message : String(error);
            throw new Error(
              `Failed to generate embeddings after ${MAX_RETRIES} attempts: ${detail}`,
              { cause: error }
            );
          }
          const parsedDelayMs = parseRetryDelayMs(error);
          const waitMs =
            parsedDelayMs !== null
              ? Math.min(
                  parsedDelayMs + RETRY_DELAY_BUFFER_MS,
                  MAX_RETRY_DELAY_MS
                )
              : Math.min(
                  BASE_RATE_LIMIT_WAIT_MS * 2 ** (attempt - 1),
                  MAX_RATE_LIMIT_WAIT_MS
                );
          stats.totalRateLimitWaitMs += waitMs;
          if (verbose) {
            const label =
              kind === "tpm" ? "TPM " : kind === "rpm" ? "RPM " : "";
            console.log(
              `Batch ${batchIndex} hit ${label}rate limit (attempt ${attempt}/${MAX_RETRIES}), waiting ${Math.ceil(waitMs / 1000)}s before retrying...`
            );
          }
          await sleepFn(waitMs);
        } else {
          throw error;
        }
      }
    }
  }

  return stats;
}

/**
 * Generates an embedding for a single paper using Google GenAI and stores it on
 * the paper object in place.
 * @param paper - The paper to generate an embedding for (modified in place).
 * @param verbose - Whether to log progress messages (default: false).
 * @param options - Optional embedding configuration and testing hooks.
 * @throws Error if GENAI_API_KEY is not set or if embedding fails after retries.
 */
export async function embedPaper(
  paper: PreprintPaper | SeedPaper,
  verbose: boolean = false,
  options: Omit<EmbedOptions, "verbose" | "batchSize" | "onProgress"> = {}
): Promise<void> {
  await embedPapers([paper], { ...options, verbose, batchSize: 1 });
}
