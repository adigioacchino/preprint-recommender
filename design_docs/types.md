# types.ts

Source: [`src/types.ts`](../src/types.ts)

Defines the shared TypeScript interfaces passed across fetchers, seed loading, embedding, similarity matching, and CLI configuration.

## Overview & Functioning

This module contains only compile-time TypeScript interfaces with no runtime code or side effects. It acts as the contract linking all pipeline stages from raw paper ingestion through final similarity reporting.

## Key Exports

| Interface | Role | Key Fields |
|---|---|---|
| `PreprintPaper` | Paper fetched from arXiv or bioRxiv | `title`, `abstract`, `authors: string[]`, `published: Date`, `link`, `embedding?: number[]` |
| `SeedPaper` | User-provided reference paper | `title`, `abstract`, `embedding?: number[]` |
| `MatchingPaper` | Matched preprint (extends `PreprintPaper`) | `closestSeed: SeedPaper`, `rawSimilarity: number`, `rescaledSimilarity: number`, `zScore?`, `seedMeanSimilarity?`, `seedStdSimilarity?` |
| `ConfigOptions` | CLI / JSON config shape | `seedFolder?`, `arxivCategories?`, `biorxivCategories?`, `lookBackDays?`, `offsetDays?`, `maxResults?`, `embeddingModel?`, `minZScore?`, `floorPercentile?`, `rescueMinZScore?`, `rescueFloorPercentile?`, `maxMatchesPerSeed?`, `verbose?` |

## Main Design Choices & Trade-offs

- **Optional `embedding` field:** Papers are created in Stage 1/2 without embeddings and mutated in place in Stage 3. Keeping `embedding?: number[]` avoids defining separate "raw" vs "embedded" wrapper types, at the cost of runtime presence checks in [`src/services/similarity.ts`](../src/services/similarity.ts).
- **String-typed numeric options in `ConfigOptions`:** `lookBackDays`, `offsetDays`, and `maxResults` are typed as `string` rather than `number` to align directly with Commander's raw CLI string options and the documented JSON config format; parsing via `parseInt` happens in [`src/cli.ts`](../src/cli.ts).
- **Minimal `SeedPaper` contract:** Only `title` and `abstract` are required so users can maintain lightweight JSON files manually.

## Dependencies & Callers

- **Dependencies:** None.
- **Callers:** Imported by [`src/cli.ts`](../src/cli.ts), [`src/index.ts`](../src/index.ts), and all service modules under `src/services/`.

## Known Limitations & Relevant Issues

- **Missing `id` field on `PreprintPaper`:** [`src/services/arxiv.ts`](../src/services/arxiv.ts) assigns an `id` property onto mapped paper objects even though `PreprintPaper` does not declare it (caught only because XML entries are typed as `any`).
- **Issue #2 (typed responses):** No interfaces exist yet for raw arXiv Atom XML or bioRxiv REST JSON responses.
- **Issue #4 (per-seed thresholds):** `SeedPaper` does not yet carry an optional per-seed minimum score-over-threshold field.
