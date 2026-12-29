# similarity.ts

Source: [`src/services/similarity.ts`](../../src/services/similarity.ts)

Matches embedded preprints to seed papers using dual-regime corpus-background z-scoring (with a legacy 90th-percentile pairwise cosine fallback for small corpora).

## Overview & Functioning

- **`getClosestSeed(preprint, seedPapers)`:** Checks that `preprint.embedding` exists (returns `null` with a warning if absent), computes cosine similarity against every seed paper with an embedding via `fast-cosine-similarity`, and returns the highest-scoring `{ closestSeed, similarity }` (or `null` if no seed papers have embeddings).
- **`getSimilarityThreshold(seedPapers, percentile = 0.9)`:** Computes cosine similarity for all unordered pairs `(i, j)` (`i < j`) of seed papers that have embeddings, sorts ascending, and returns the value at the requested `percentile` in `[0, 1)` (default: `0.9`). Throws `RangeError` for invalid percentiles or `Error` if no pairs exist.
- **`computeSeedBackgroundStats(preprints, seedPapers)`:** Computes each embedded seed's population mean ($\mu$), population standard deviation ($\sigma$), and `maxSimilarity` over all embedded preprints in the batch.
- **`matchPreprintsWithZScore(preprints, seedPapers, options)`:**
  - Dual-regime matching when embedded preprints `>= minCorpusSize` (default: `20`):
    1. **Primary gate:** `cos(p, s) >= getSimilarityThreshold(seeds, floorPercentile)` (default: `0.9`) **and** `z >= minZScore` (default: `3.5`). Cuts moderate-similarity noise on full weekday mixed-domain batches.
    2. **Rescue gate:** `cos(p, s) >= getSimilarityThreshold(seeds, rescueFloorPercentile)` (default: `0.75`) **and** `z >= rescueMinZScore` (default: `5.0`). Preserves sharp extreme outliers on low-baseline niche seeds while keeping the `p75` floor protection on empty-domain days.
  - Evaluates all seeds per preprint and assigns the winning seed by **highest z-score** (tie-break: highest raw cosine similarity).
  - Rescales displayed `rescaledSimilarity` against `Math.min(floorThreshold, rescueFloorThreshold)` so all matches remain non-negative and monotonic with cosine similarity.
  - Caps matches per seed at `maxMatchesPerSeed` (default: `5`; `0` = unlimited), keeping the highest z-score entries.
  - Returns `rescueThreshold` alongside `threshold` in z-score mode (omitted in fallback mode).
  - Falls back cleanly to legacy global 90th-percentile cosine matching when embedded preprints `< minCorpusSize`.

## Key Exports

| Symbol | Purpose |
|---|---|
| `DEFAULT_MIN_Z_SCORE` | `3.5` |
| `DEFAULT_FLOOR_PERCENTILE` | `0.9` |
| `DEFAULT_RESCUE_MIN_Z_SCORE` | `5.0` |
| `DEFAULT_RESCUE_FLOOR_PERCENTILE` | `0.75` |
| `DEFAULT_MAX_MATCHES_PER_SEED` | `5` |
| `DEFAULT_MIN_CORPUS_SIZE_FOR_Z_SCORE` | `20` |
| `getClosestSeed` | Returns `{ closestSeed, similarity } \| null` by raw cosine similarity |
| `getSimilarityThreshold` | Pairwise seed cosine similarity percentile (default `0.9`) |
| `computeSeedBackgroundStats` | Per-seed `{ seed, mean, std, maxSimilarity }` over embedded preprints |
| `matchPreprintsWithZScore` | Dual-regime z-score matching with per-seed cap and small-corpus fallback |
| `SeedBackgroundStats`, `ZScoreMatchOptions`, `ZScoreMatchResult` | Public TypeScript interfaces |

## Main Design Choices & Trade-offs

- **Dual-regime z-scoring (`p90` & `z >= 3.5`, OR `p75` & `z >= 5.0`):** In mixed cross-domain weekday corpora (~600+ papers dominated by one source such as arXiv CS/ML), low-baseline niche seeds have `mean + 3 * std < p75`, so a single `p75` + `z >= 3.0` gate degenerates to a flat `p75` cosine floor and admits 20–30+ matches/day. Raising a single floor to `p90` removes that noise but suppresses sharp 5–6.5σ outliers on low-baseline niche seeds. Pairing a tighter primary gate with an extreme-outlier rescue gate keeps daily volume manageable without losing high-z niche outliers, while preserving the `p75` empty-domain floor.
- **Rescale against `Math.min(floorThreshold, rescueFloorThreshold)`:** Guarantees non-negative, monotonic `0–100%` display scores for both primary and rescue matches.
- **Assign by winning z-score (not raw cosine):** Prevents a high-baseline LLM seed from stealing cross-disciplinary papers from a sharper domain seed.
- **Per-seed match cap (`maxMatchesPerSeed = 5`):** Prevents any single seed from dominating a daily report.
- **Self-calibrating pairwise seed floor:** Avoids hardcoded magic cosine cutoffs across embedding models or seed sets.
- **Small-corpus fallback:** Keeps narrow single-category runs and tiny tests usable via legacy p90 matching.

## Dependencies & Callers

- **Dependencies:** `fast-cosine-similarity`, `PreprintPaper` and `SeedPaper` ([`src/types.ts`](../../src/types.ts)).
- **Callers:** [`src/cli.ts`](../../src/cli.ts), re-exported via [`src/services/index.ts`](../../src/services/index.ts), tested by [`tests/similarity.test.ts`](../../tests/similarity.test.ts).

## Known Limitations & Relevant Issues

- **Issue #4 (per-seed thresholds):** Background z-scoring and per-seed match caps now equalize sensitivity across seed domains, but individual seed JSON files cannot yet override `minZScore` or `maxMatchesPerSeed` individually.
- **Issue #3 (test coverage):** End-to-end embedding + similarity behavior is not yet covered by an integrated test.
- **Minimum seed requirement:** Throws when given 0 or 1 embedded seed papers (no fallback threshold).
- **No `null` seed check when `highestSimilarity === -1`:** If all cosine similarities were literally `-1`, `closestSeed` would remain `null` (unlikely with text embeddings, where values are usually positive).
