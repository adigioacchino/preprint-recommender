# embedder.ts

Source: [`src/services/embedder.ts`](../../src/services/embedder.ts)

Generates 3072-dimensional vector embeddings for papers' titles and abstracts using Google GenAI (default: `gemini-embedding-2`) in batches of up to 20 papers, with proactive rolling 60-second pacing, `RetryInfo.retryDelay` parsing (with exponential-backoff fallback), and per-metric RPM/TPM retry tracking.

## Overview & Functioning

`embedPapers(papers, options)` performs:
1. Validates `batchSize` is an integer in `[1, 20]` (default: `20`, capped at `MAX_EMBEDDING_BATCH_SIZE = 20`) and `maxPapersPerMinute` is a finite number `>= 0` (default: `100`; `0` disables proactive pacing).
2. Filters out papers that already have a non-empty `paper.embedding` array (tracking `skippedPapers`). Returns early (calling `onProgress`) if nothing needs embedding.
3. Reuses an injected `options.client` or constructs a single `new GoogleGenAI({ apiKey })` from `process.env.GENAI_API_KEY` across all batches.
4. Builds `EmbedContentConfig` via `buildEmbedConfig(model, outputDimensionality)`:
   - Always sets `outputDimensionality` (default: `3072`).
   - Includes `taskType: "CLUSTERING"` only for `gemini-embedding-001` / `models/gemini-embedding-001`, omitting it for `gemini-embedding-2` (which does not support `taskType`).
5. Iterates sequentially in slices of `batchSize`, formatting each paper as `${paper.title}\n\n${paper.abstract}` and estimating tokens as `Math.ceil(text.length / 4)`.
6. Before sending a batch (when `maxPapersPerMinute > 0`), prunes entries older than 60s from the rolling window and sleeps just until the oldest entry ages out (`oldest.timestamp + 60_000 - now + 1_000` ms) whenever `windowPapers + batch.length > maxPapersPerMinute`, accumulating `totalPacingWaitMs`.
7. Calls `genai.models.embedContent({ model, contents: texts, config })` (which uses `batchEmbedContents` under the hood), validates `response.embeddings` matches `batch.length` with non-empty numeric `.values`, mutates `paper.embedding` in place, records `{ timestamp, tokens, papers }` in the rolling 60-second window, updates `peakEstimatedTpm` and `crossedTpmEstimate`, and calls `onProgress`.
8. On rate-limit errors (matching `status === 429` or lowercase message substrings `"quota"`, `"rate-limit"`, `"rate limit"`, `"429"`, `"resource_exhausted"`), increments `rateLimitHits` and classifies the failure via `classifyRateLimitError` into `rpmRateLimitHits`, `tpmRateLimitHits`, or uncategorized. Retries up to 5 attempts, sleeping `parseRetryDelayMs(error) + 1_000` ms (capped at `65s`) when `RetryInfo.retryDelay` or `"retry in Xs"` is present, or falling back to exponential backoff (`15s`, `30s`, `60s`, `60s`; capped at `60s`). Non-rate-limit errors are rethrown immediately.

`embedPaper(paper, verbose, options)` is a thin backward-compatible wrapper around `embedPapers([paper], { ...options, verbose, batchSize: 1 })`.

## Key Exports

| Symbol | Purpose |
|---|---|
| `DEFAULT_EMBEDDING_MODEL` | `"gemini-embedding-2"` |
| `DEFAULT_EMBEDDING_BATCH_SIZE` | `20` |
| `MAX_EMBEDDING_BATCH_SIZE` | `20` |
| `DEFAULT_MAX_PAPERS_PER_MINUTE` | `100` |
| `FREE_TIER_TPM_LIMIT` | `30_000` |
| `embedPapers(papers, options?)` | Batched embedding with pacing, retries, progress callback, client reuse, and `EmbedStats` return value |
| `embedPaper(paper, verbose?, options?)` | Single-paper wrapper around `embedPapers` |
| `buildEmbedConfig(model, outputDimensionality)` | Conditionally omits `taskType` for models other than `gemini-embedding-001` |
| `estimateTokens(text)` | `Math.ceil(text.length / 4)` heuristic token estimator |
| `parseRetryDelayMs(error)` | Extracts `RetryInfo.retryDelay` (or text fallback) in milliseconds |
| `classifyRateLimitError(error)` | Classifies rate-limit errors as `"tpm"`, `"rpm"`, or `"other"` |
| `isRateLimitError(error)` / `isTpmRateLimitError(error)` | Rate-limit error predicates |
| `EmbedOptions`, `EmbedStats`, `TpmWindowEntry` | Public TypeScript interfaces |

## Main Design Choices & Trade-offs

- **Default `gemini-embedding-2` with configurable fallback:** Moves to the newer GA model (4× context window, higher retrieval quality, automatic renormalization for truncated dimensions) while preserving `gemini-embedding-001` opt-in via config/CLI. Note that vector spaces of `gemini-embedding-001` and `gemini-embedding-2` are incompatible, so any cached `embedding` values stored in seed JSON files must match the configured model.
- **Hard cap of 20 papers per batch:** Reduces HTTP round-trips and speeds up paid-tier or small runs while keeping batch payloads comfortably below the 100-item `batchEmbedContents` API limit. On the Free Tier, Google AI Studio meters RPM and RPD per item rather than per batch HTTP call.
- **Proactive rolling 60-second pacing (`100 papers/min`):** Keeps burst traffic inside both the 100 RPM and 30K TPM Free Tier limits, avoiding repeated 429 failures and backoff overshoot while staying at the ~6-minute throughput floor for ~600 papers.
- **Server-directed `retryDelay` with backoff fallback:** Honors Google's exact `RetryInfo.retryDelay` (+1s buffer, capped at 65s) when a 429 still occurs, eliminating unnecessary oversleeping compared to blind exponential backoff.
- **Conditional `taskType`:** Avoids `INVALID_ARGUMENT` errors on `gemini-embedding-2` while preserving `CLUSTERING` behavior for `gemini-embedding-001`.
- **Single reused client & skip-existing-embedding:** Eliminates per-paper client instantiation and respects precomputed `paper.embedding` values.

## Dependencies & Callers

- **Dependencies:** `@google/genai`, `PreprintPaper` and `SeedPaper` ([`src/types.ts`](../../src/types.ts)).
- **Callers:** [`src/cli.ts`](../../src/cli.ts), re-exported via [`src/services/index.ts`](../../src/services/index.ts), tested by [`tests/embedder.unit.test.ts`](../../tests/embedder.unit.test.ts) and [`tests/embedder.integration.test.ts`](../../tests/embedder.integration.test.ts).

## Known Limitations & Relevant Issues

- **Heuristic token count:** `chars / 4` is an approximation rather than an exact tokenizer count; rely on `tpmRateLimitHits` and Google AI Studio dashboards for exact token usage.
- **Issue #3 (test coverage):** Needs combined embedding + similarity integration tests.
