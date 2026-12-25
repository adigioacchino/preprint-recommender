# embedder.ts

Source: [`src/services/embedder.ts`](../../src/services/embedder.ts)

Generates vector embeddings for a paper's title and abstract using Google GenAI (`gemini-embedding-001`) with retry handling for rate limits.

## Overview & Functioning

`embedPaper(paper, verbose)` performs:
1. Validates `process.env.GENAI_API_KEY` (throws if missing).
2. Instantiates `new GoogleGenAI({ apiKey })`.
3. Formats input text as `${paper.title}\n\n${paper.abstract}`.
4. Loops up to `maxRetries = 5`, calling `genai.models.embedContent` with:
   - `model: "gemini-embedding-001"`
   - `outputDimensionality: 3072`
   - `taskType: "CLUSTERING"`
5. Extracts `response.embeddings[0].values` and mutates `paper.embedding` in place.
6. On rate-limit errors (matched by `isRateLimitError`), sleeps `RATE_LIMIT_WAIT_MS` (60 seconds) and retries; non-rate-limit errors are rethrown immediately. Throws after 5 failed attempts.

## Key Exports

| Function | Parameters & Defaults | Returns | Error Behavior |
|---|---|---|---|
| `embedPaper` | `paper: PreprintPaper \| SeedPaper`, `verbose = false` | `Promise<void>` (mutates `paper.embedding`) | Throws if `GENAI_API_KEY` is unset, on non-rate-limit errors, or after 5 rate-limited attempts. |

## Main Design Choices & Trade-offs

- **Title + abstract embedding:** Balances semantic richness with low token usage and matches the fields guaranteed on both `PreprintPaper` and `SeedPaper`.
- **`CLUSTERING` task type & 3072 dimensions:** Optimizes embeddings for cosine similarity grouping between seed papers and candidate preprints using the model's full dimensionality.
- **In-place mutation (`paper.embedding`):** Avoids copying paper arrays during Stage 3, though it couples callers to side effects.
- **60-second rate-limit wait:** Targets Google AI Studio free-tier per-minute quotas without immediately failing long daily runs.

## Dependencies & Callers

- **Dependencies:** `@google/genai`, `PreprintPaper` and `SeedPaper` ([`src/types.ts`](../../src/types.ts)).
- **Callers:** [`src/cli.ts`](../../src/cli.ts), re-exported via [`src/services/index.ts`](../../src/services/index.ts), tested by [`tests/embedder.integration.test.ts`](../../tests/embedder.integration.test.ts).

## Known Limitations & Relevant Issues

- **Case-sensitive bug in `isRateLimitError`:** The function lowercases `error.message` and then checks `message.includes("RESOURCE_EXHAUSTED")` (uppercase), so that branch can never match.
- **Fixed wait vs JSDoc:** JSDoc claims "exponential backoff", but the code always waits a constant `60_000` ms.
- **Client created per paper:** A new `GoogleGenAI` instance is constructed on every `embedPaper` call rather than reused across a batch.
- **Ignores existing embeddings:** Does not short-circuit if `paper.embedding` is already populated, even though [`src/services/load-seed-papers.ts`](../../src/services/load-seed-papers.ts) preserves it.
- **Unchecked response shape:** Accesses `response.embeddings[0].values` directly without guarding against missing or empty `embeddings`.
- **Issue #3 (test coverage):** Needs combined embedding + similarity integration tests.
