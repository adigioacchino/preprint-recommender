# services/index.ts

Source: [`src/services/index.ts`](../../src/services/index.ts)

Barrel module re-exporting the core service functions for library consumers.

## Key Exports

- From [`./arxiv.ts`](./arxiv.md): `fetchRecentPapersArxiv`
- From [`./biorxiv.ts`](./biorxiv.md): `fetchRecentPapersBiorxiv`
- From [`./embedder.ts`](./embedder.md): `embedPaper`
- From [`./load-seed-papers.ts`](./load-seed-papers.md): `loadSeedPapers`
- From [`./similarity.ts`](./similarity.md): `getClosestSeed`, `getSimilarityThreshold`

## Main Design Choices & Trade-offs

- Exposes only the high-level pipeline functions (omitting single-category fetchers and CLI-oriented [`config-loader.ts`](./config-loader.md)) to keep the public service surface minimal.

## Dependencies & Callers

- **Callers:** Re-exported by [`src/index.ts`](../../src/index.ts) (`export * from "./services"`).
