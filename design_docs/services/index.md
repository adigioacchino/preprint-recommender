# services/index.ts

Source: [`src/services/index.ts`](../../src/services/index.ts)

Barrel module re-exporting the core service functions for library consumers.

## Key Exports

- From [`./arxiv.ts`](./arxiv.md): `fetchRecentPapersArxiv`
- From [`./biorxiv.ts`](./biorxiv.md): `fetchRecentPapersBiorxiv`
- From [`./embedder.ts`](./embedder.md): `embedPaper`
- From [`./load-seed-papers.ts`](./load-seed-papers.md): `loadSeedPapers`
- From [`./similarity.ts`](./similarity.md): `DEFAULT_MIN_Z_SCORE`, `DEFAULT_FLOOR_PERCENTILE`, `DEFAULT_RESCUE_MIN_Z_SCORE`, `DEFAULT_RESCUE_FLOOR_PERCENTILE`, `DEFAULT_MAX_MATCHES_PER_SEED`, `DEFAULT_MIN_CORPUS_SIZE_FOR_Z_SCORE`, `computeSeedBackgroundStats`, `getClosestSeed`, `getSimilarityThreshold`, `matchPreprintsWithZScore` (and types `SeedBackgroundStats`, `ZScoreMatchOptions`, `ZScoreMatchResult`)

## Main Design Choices & Trade-offs

- Exposes only the high-level pipeline functions (omitting single-category fetchers and CLI-oriented [`config-loader.ts`](./config-loader.md)) to keep the public service surface minimal.

## Dependencies & Callers

- **Callers:** Re-exported by [`src/index.ts`](../../src/index.ts) (`export * from "./services"`).
