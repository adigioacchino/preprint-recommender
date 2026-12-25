# cli.ts

Source: [`src/cli.ts`](../src/cli.ts)

Executable CLI entry point (`bin.preprint-recommender` → `dist/cli.js`) that orchestrates the 4-stage recommendation pipeline and prints a Markdown report to stdout.

## Overview & Functioning

Registers a single Commander command `preprint-recommender run`:

1. **Config & validation:** Loads and merges config via [`getConfig`](../src/services/config-loader.ts), parses `lookBackDays` (default `"1"`), `offsetDays` (default `"7"`), and `maxResults` (default `"2000"`). Exits with code `1` if `seedFolder` is missing or if both `arxivCategories` and `biorxivCategories` are empty/unset.
2. **Stage 1 — Fetch papers:** Logs the local `yyyy-mm-dd` date range from [`getPreprintDateRange`](./utils/date.md), calls [`fetchRecentPapersArxiv`](./services/arxiv.md), then pushes results from [`fetchRecentPapersBiorxiv`](./services/biorxiv.md).
3. **Stage 2 — Load seed papers:** Calls [`loadSeedPapers`](./services/load-seed-papers.md).
4. **Stage 3 — Embed papers:** Sequentially embeds all preprints, then all seed papers via [`embedPaper`](./services/embedder.md), displaying `cli-progress` bars for each loop.
5. **Stage 4 — Match & print report:** Computes the global threshold via [`getSimilarityThreshold`](./services/similarity.md), matches preprints with `similarity >= threshold`, rescales similarity to a `0–100%` score:
   ```ts
   ((result.similarity - similarityThreshold) / (1 - similarityThreshold)) * 100
   ```
   Groups matches by `closestSeed.title`, sorts each group descending by rescaled score, and prints Markdown headings/bullets with links to stdout.

## Key Exports

No library exports. Exposes the `preprint-recommender` binary (`run` subcommand) with flags:
- `-c --config <path>`
- `-s --seed-folder <folder>`
- `--arxiv-categories <categories...>`
- `--biorxiv-categories <categories...>`
- `-l --look-back <days>`
- `-o --offset <days>`
- `-m --max-results <results>`
- `-v --verbose`

## Main Design Choices & Trade-offs

- **Stdout Markdown contract:** Printing clean Markdown directly to stdout decouples recommendation logic from email delivery; [`.github/workflows/reusable-preprint-recommender.yml`](../.github/workflows/reusable-preprint-recommender.yml) simply captures stdout into `report.txt` and converts it to HTML email.
- **Rescaled 0–100% score:** Makes match strength above threshold easier for readers to scan than raw cosine similarity values clustered near e.g. `0.78–0.86`.
- **Sequential embedding loops:** Respects GenAI API rate limits and pairs naturally with per-paper progress bars.

## Dependencies & Callers

- **Dependencies:** `commander`, `cli-progress`, `MatchingPaper` ([`src/types.ts`](../src/types.ts)), `getPreprintDateRange` ([`src/utils/date.ts`](../src/utils/date.ts)), services (`arxiv`, `biorxiv`, `config-loader`, `embedder`, `load-seed-papers`, `similarity`).
- **Callers:** Users via `npx preprint-recommender run` and [`.github/workflows/reusable-preprint-recommender.yml`](../.github/workflows/reusable-preprint-recommender.yml).

## Known Limitations & Relevant Issues

- **Unguarded single-source configs:** Always calls both `fetchRecentPapersArxiv(arxivCategories, ...)` and `fetchRecentPapersBiorxiv(biorxivCategories, ...)`. If only one server's categories are specified, the other array is `undefined` and iterating `for (const category of categories)` throws.
- **CLI flag name mismatch:** Commander exposes `-l --look-back` as `options.lookBack` and `-o --offset` as `options.offset`, which do not match `lookBackDays` / `offsetDays` in [`config-loader.ts`](./services/config-loader.md).
- **Ignores `config.verbose`:** Reads `const verbose = options.verbose ?? false`, ignoring `verbose` from `preprint-recommender-config.json`.
- **Version drift:** Hardcodes `.version("1.0.0")` while [`package.json`](../package.json) is `1.1.0`.
- **Progress bar ordering:** The seed bar calls `seedBar.update(index + 1)` *before* `await embedPaper(paper)` (the preprint bar updates *after*).
- **Issue #1 resolved:** Fetch failures now retry transient errors and throw out of Stage 1, causing the CLI to exit non-zero so `pipefail` stops automated workflows from emailing empty reports.
