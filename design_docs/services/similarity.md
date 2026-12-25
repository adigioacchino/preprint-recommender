# similarity.ts

Source: [`src/services/similarity.ts`](../../src/services/similarity.ts)

Matches embedded preprints to their closest seed paper and computes a global similarity threshold from the seed set.

## Overview & Functioning

- **`getClosestSeed(preprint, seedPapers)`:** Checks that `preprint.embedding` exists (returns `null` with a warning if absent), computes cosine similarity against every seed paper with an embedding via `fast-cosine-similarity`, and returns the highest-scoring `{ closestSeed, similarity }` (or `null` if no seed papers have embeddings).
- **`getSimilarityThreshold(seedPapers)`:** Computes cosine similarity for all unordered pairs `(i, j)` (`i < j`) of seed papers that have embeddings, sorts ascending, and returns the value at `Math.floor(similarities.length * 0.9)` (90th percentile). Throws if no pairs exist.

## Key Exports

| Function | Parameters | Returns | Error Behavior |
|---|---|---|---|
| `getClosestSeed` | `preprint: PreprintPaper`, `seedPapers: SeedPaper[]` | `{ closestSeed: SeedPaper; similarity: number } \| null` | Warns and returns `null` when preprint or all seeds lack embeddings. |
| `getSimilarityThreshold` | `seedPapers: SeedPaper[]` | `number` | Throws if fewer than 2 seed papers have embeddings. |

## Main Design Choices & Trade-offs

- **Self-calibrating 90th-percentile threshold:** Adapts automatically to how cohesive a user's seed collection is, avoiding a hardcoded magic cosine cutoff that breaks across domains or embedding model updates.
- **Pairwise seed comparison ($O(n^2)$):** Cheap for typical researcher seed sets (tens of papers) and simple to reason about.
- **`fast-cosine-similarity` dependency:** Avoids reimplementing vector dot-product/norm math.

## Dependencies & Callers

- **Dependencies:** `fast-cosine-similarity`, `PreprintPaper` and `SeedPaper` ([`src/types.ts`](../../src/types.ts)).
- **Callers:** [`src/cli.ts`](../../src/cli.ts), re-exported via [`src/services/index.ts`](../../src/services/index.ts), tested by [`tests/similarity.test.ts`](../../tests/similarity.test.ts).

## Known Limitations & Relevant Issues

- **Issue #4 (global threshold only):** Uses one global threshold across all seed papers, so a broad or outlier seed paper cannot specify its own minimum score-over-threshold.
- **Issue #3 (test coverage):** End-to-end embedding + similarity behavior is not yet covered by an integrated test.
- **Minimum seed requirement:** Throws when given 0 or 1 embedded seed papers (no fallback threshold).
- **No `null` seed check when `highestSimilarity === -1`:** If all cosine similarities were literally `-1`, `closestSeed` would remain `null` (unlikely with text embeddings, where values are usually positive).
