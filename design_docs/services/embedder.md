# embedder.ts

Source: [`src/services/embedder.ts`](../../src/services/embedder.ts)

Generates 3072-dimensional vector embeddings for papers' titles and abstracts using Google GenAI (default: `gemini-embedding-2`) in batches of up to 20 papers, with exponential-backoff retries and rolling 60-second 30k TPM tracking.

## Overview & Functioning

`embedPapers(papers, options)` performs:
1. Validates `batchSize` is an integer in `[1, 20]` (default: `20`, capped at `MAX_EMBEDDING_BATCH_SIZE = 20`).
2. Filters out papers that already have a non-empty `paper.embedding` array (tracking `skippedPapers`). Returns early (calling `onProgress`) if nothing needs embedding.
3. Reuses an injected `options.client` or constructs a single `new GoogleGenAI({ apiKey })` from `process.env.GENAI_API_KEY` across all batches.
4. Builds `EmbedContentConfig` via `buildEmbedConfig(model, outputDimensionality)`:
   - Always sets `outputDimensionality` (default: `3072`).
   - Includes `taskType: "CLUSTERING"` only for `gemini-embedding-001` / `models/gemini-embedding-001`, omitting it for `gemini-embedding-2` (which does not support `taskType`).
5. Iterates sequentially in slices of `batchSize`, formatting each paper as `${paper.title}\n\n${paper.abstract}`, estimating tokens as `Math.ceil(text.length / 4)`, and calling `genai.models.embedContent({ model, contents: texts, config })` (which uses `batchEmbedContents` under the hood).
6. Validates `response.embeddings` is an array matching `batch.length` with non-empty numeric `.values` for every item, mutates `paper.embedding` in place, updates the rolling 60-second TPM window, records `peakEstimatedTpm` and `crossedTpmEstimate` (vs `FREE_TIER_TPM_LIMIT = 30_000`), and calls `onProgress`.
7. On rate-limit errors (matching `status === 429` or lowercase message substrings `"quota"`, `"rate-limit"`, `"rate limit"`, `"429"`, `"resource_exhausted"`), increments `rateLimitHits` (and `tpmRateLimitHits` if the message mentions `token` or `tpm`) and retries up to 5 attempts with exponential backoff (`15s`, `30s`, `60s`, `60s`; capped at 60s). Non-rate-limit errors are rethrown immediately.

`embedPaper(paper, verbose, options)` is a thin backward-compatible wrapper around `embedPapers([paper], { ...options, verbose, batchSize: 1 })`.

## Key Exports

| Symbol | Purpose |
|---|---|
| `DEFAULT_EMBEDDING_MODEL` | `"gemini-embedding-2"` |
| `DEFAULT_EMBEDDING_BATCH_SIZE` | `20` |
| `MAX_EMBEDDING_BATCH_SIZE` | `20` |
| `FREE_TIER_TPM_LIMIT` | `30_000` |
| `embedPapers(papers, options?)` | Batched embedding with progress callback, client reuse, retries, and `EmbedStats` return value |
| `embedPaper(paper, verbose?, options?)` | Single-paper wrapper around `embedPapers` |
| `buildEmbedConfig(model, outputDimensionality)` | Conditionally omits `taskType` for models other than `gemini-embedding-001` |
| `estimateTokens(text)` | `Math.ceil(text.length / 4)` heuristic token estimator |
| `isRateLimitError(error)` / `isTpmRateLimitError(error)` | Case-insensitive error classifiers |
| `EmbedOptions`, `EmbedStats`, `TpmWindowEntry` | Public TypeScript interfaces |

## Main Design Choices & Trade-offs

- **Default `gemini-embedding-2` with configurable fallback:** Moves to the newer GA model (4× context window, higher retrieval quality, automatic renormalization for truncated dimensions) while preserving `gemini-embedding-001` opt-in via config/CLI. Note that vector spaces of `gemini-embedding-001` and `gemini-embedding-2` are incompatible, so any cached `embedding` values stored in seed JSON files must match the configured model.
- **Hard cap of 20 papers per batch:** Cuts daily free-tier RPD usage by ~20× compared to per-paper calls while keeping individual batch payloads comfortably below the 30k TPM ceiling and the 100-item `batchEmbedContents` limit.
- **Rolling 60-second TPM estimate:** Uses a lightweight `chars / 4` estimate shared across preprint and seed calls so daily reports flag whenever estimated throughput crosses 30,000 TPM or the API returns TPM/429 errors.
- **Conditional `taskType`:** Avoids `INVALID_ARGUMENT` errors on `gemini-embedding-2` while preserving `CLUSTERING` behavior for `gemini-embedding-001`.
- **Single reused client & skip-existing-embedding:** Eliminates per-paper client instantiation and respects precomputed `paper.embedding` values.

## Dependencies & Callers

- **Dependencies:** `@google/genai`, `PreprintPaper` and `SeedPaper` ([`src/types.ts`](../../src/types.ts)).
- **Callers:** [`src/cli.ts`](../../src/cli.ts), re-exported via [`src/services/index.ts`](../../src/services/index.ts), tested by [`tests/embedder.unit.test.ts`](../../tests/embedder.unit.test.ts) and [`tests/embedder.integration.test.ts`](../../tests/embedder.integration.test.ts).

## Known Limitations & Relevant Issues

- **Heuristic token count:** `chars / 4` is an approximation rather than an exact tokenizer count; treat `crossedTpmEstimate` as an early-warning indicator alongside actual API `tpmRateLimitHits`.
- **Issue #3 (test coverage):** Needs combined embedding + similarity integration tests.
