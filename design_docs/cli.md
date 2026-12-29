# cli.ts

Source: [`src/cli.ts`](../src/cli.ts)

Executable CLI entry point (`bin.preprint-recommender` → `dist/cli.js`) that orchestrates the 4-stage recommendation pipeline and prints a Markdown report to stdout.

## Overview & Functioning

Registers a single Commander command `preprint-recommender run`:

1. **Config & validation:** Loads and merges config via [`getConfig`](../src/services/config-loader.ts), parses `lookBackDays` (default `"1"`), `offsetDays` (default `"7"`), `maxResults` (default `"2000"`), and `embeddingModel` (default [`DEFAULT_EMBEDDING_MODEL`](./services/embedder.md) = `"gemini-embedding-2"`). Exits with code `1` if `seedFolder` is missing or if both `arxivCategories` and `biorxivCategories` are empty/unset.
2. **Stage 1 — Fetch papers:** Logs the local `yyyy-mm-dd` date range from [`getPreprintDateRange`](./utils/date.md), calls [`fetchRecentPapersArxiv`](./services/arxiv.md), then pushes results from [`fetchRecentPapersBiorxiv`](./services/biorxiv.md).
3. **Stage 2 — Load seed papers:** Calls [`loadSeedPapers`](./services/load-seed-papers.md).
4. **Stage 3 — Embed papers:** Logs the active model and batch size (`20`), shares a single rolling 60-second `TpmWindowEntry[]` across preprint and seed calls, and embeds preprints then seed papers in batches via [`embedPapers`](./services/embedder.md) with `cli-progress` bars. Prints a single `Embedding summary:` line reporting total papers, batches, estimated total tokens, peak estimated tokens/min, pacing wait time, total retries broken down into RPM and TPM counts, and retry wait time.
5. **Stage 4 — Match & print report:** Calls [`matchPreprintsWithZScore`](./services/similarity.md) with dual-regime defaults: primary gate `floorPercentile` (`0.9`) and `minZScore` (`3.5`), extreme-outlier rescue gate `rescueFloorPercentile` (`0.75`) and `rescueMinZScore` (`5.0`), and `maxMatchesPerSeed` (`5`). Prints a concise matching-mode summary line (and per-seed `mu`, `std`, `max` stats under `--verbose`), groups matches by `closestSeed.title`, sorts each group descending by `zScore` (or `rescaledSimilarity` in fallback mode), and prints Markdown bullets preserving `| similarity above threshold (0-100%): **XX.XX%**` while appending plain `| z-score: Z.ZZ (cos: C.CCC)` for downstream parser compatibility.

## Key Exports

No library exports. Exposes the `preprint-recommender` binary (`run` subcommand) with flags:
- `-c --config <path>`
- `-s --seed-folder <folder>`
- `--arxiv-categories <categories...>`
- `--biorxiv-categories <categories...>`
- `-l --look-back <days>`
- `-o --offset <days>`
- `-m --max-results <results>`
- `--embedding-model <model>`
- `--min-z-score <z>`
- `--floor-percentile <p>`
- `--rescue-min-z-score <z>`
- `--rescue-floor-percentile <p>`
- `--max-matches-per-seed <n>`
- `-v --verbose`

## Main Design Choices & Trade-offs

- **Stdout Markdown contract:** Printing clean Markdown directly to stdout decouples recommendation logic from email delivery; [`.github/workflows/reusable-preprint-recommender.yml`](../.github/workflows/reusable-preprint-recommender.yml) simply captures stdout into `report.txt` and converts it to HTML email.
- **Rescaled 0–100% score:** Makes match strength above threshold easier for readers to scan than raw cosine similarity values clustered near e.g. `0.78–0.86`.
- **Compact embedding summary:** Reports pacing time and separate RPM/TPM retry counts in a single line without emitting noisy warning blockquotes for routine Free Tier pacing.

## Dependencies & Callers

- **Dependencies:** `commander`, `cli-progress`, `MatchingPaper` ([`src/types.ts`](../src/types.ts)), `getPreprintDateRange` ([`src/utils/date.ts`](../src/utils/date.ts)), services (`arxiv`, `biorxiv`, `config-loader`, `embedder`, `load-seed-papers`, `similarity`).
- **Callers:** Users via `npx preprint-recommender run` and [`.github/workflows/reusable-preprint-recommender.yml`](../.github/workflows/reusable-preprint-recommender.yml).

## Known Limitations & Relevant Issues

- **Unguarded single-source configs:** Always calls both `fetchRecentPapersArxiv(arxivCategories, ...)` and `fetchRecentPapersBiorxiv(biorxivCategories, ...)`. If only one server's categories are specified, the other array is `undefined` and iterating `for (const category of categories)` throws.
- **CLI flag name mismatch:** Commander exposes `-l --look-back` as `options.lookBack` and `-o --offset` as `options.offset`, which do not match `lookBackDays` / `offsetDays` in [`config-loader.ts`](./services/config-loader.md).
- **Ignores `config.verbose`:** Reads `const verbose = options.verbose ?? false`, ignoring `verbose` from `preprint-recommender-config.json`.
- **Version drift:** Hardcodes `.version("1.0.0")` while [`package.json`](../package.json) is `1.1.0`.
