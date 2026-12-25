# load-seed-papers.ts

Source: [`src/services/load-seed-papers.ts`](../../src/services/load-seed-papers.ts)

Loads and validates user-supplied seed paper JSON files from a folder.

## Overview & Functioning

`loadSeedPapers(seedFolder)` lists directory entries via `fs/promises.readdir`, then reads and parses every entry concurrently with `Promise.all`. Each parsed object is accepted if both `title` and `abstract` are truthy (preserving an optional `embedding` field). Invalid or unreadable files are converted to `null` and filtered out of the returned array.

## Key Exports

| Function | Parameters | Returns | Error Behavior |
|---|---|---|---|
| `loadSeedPapers` | `seedFolder: string` | `Promise<SeedPaper[]>` | Rejects if `seedFolder` cannot be read (`readdir` fails). Skips individual bad files with `console.warn` / `console.error`. |

## Main Design Choices & Trade-offs

- **One JSON file per seed paper:** Makes maintaining personal seed collections straightforward in git (easy to add, remove, or diff individual papers, as seen in `preprint-recommender-runner-private/seed_papers/`).
- **Parallel reads (`Promise.all`):** Keeps I/O fast even as seed collections grow.
- **Skip-and-warn fault tolerance:** A single malformed seed file does not abort the entire daily recommendation run.
- **Preserves optional `embedding`:** Leaves room for precomputed embeddings on disk, although [`src/services/embedder.ts`](../../src/services/embedder.ts) currently always re-embeds papers.

## Dependencies & Callers

- **Dependencies:** `node:fs/promises` (imported as `fs/promises`), `node:path` (imported as `path`), `SeedPaper` from [`src/types.ts`](../../src/types.ts).
- **Callers:** [`src/cli.ts`](../../src/cli.ts), re-exported via [`src/services/index.ts`](../../src/services/index.ts), tested by [`tests/seed.test.ts`](../../tests/seed.test.ts).

## Known Limitations & Relevant Issues

- **No `.json` / file-type filter:** Every directory entry returned by `readdir` is read as UTF-8 JSON, so subdirectories or stray files (e.g., `.DS_Store`, `README.md`) trigger `console.error` before being skipped.
- **No schema validation beyond truthiness:** Non-string `title`/`abstract` or malformed `embedding` arrays pass through unchecked.
- **Silent empty result:** If all files are skipped (or the folder is empty), `loadSeedPapers` returns `[]` and failure is deferred until similarity threshold computation throws in Stage 4.
