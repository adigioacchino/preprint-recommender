#!/usr/bin/env node
import { Command } from "commander";
import cliProgress from "cli-progress";

import type { MatchingPaper } from "./types.js";
import { fetchRecentPapersArxiv } from "./services/arxiv.js";
import { fetchRecentPapersBiorxiv } from "./services/biorxiv.js";
import { getConfig } from "./services/config-loader.js";
import {
  embedPapers,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_EMBEDDING_BATCH_SIZE,
  type EmbedStats,
  type TpmWindowEntry,
} from "./services/embedder.js";
import { loadSeedPapers } from "./services/load-seed-papers.js";
import {
  DEFAULT_FLOOR_PERCENTILE,
  DEFAULT_MAX_MATCHES_PER_SEED,
  DEFAULT_MIN_Z_SCORE,
  DEFAULT_RESCUE_FLOOR_PERCENTILE,
  DEFAULT_RESCUE_MIN_Z_SCORE,
  matchPreprintsWithZScore,
} from "./services/similarity.js";
import { getPreprintDateRange } from "./utils/date.js";

const program = new Command();

program
  .name("preprint-recommender")
  .description(
    "A CLI tool to fetch and embed daily preprints from arXiv using Google GenAI."
  )
  .version("1.0.0");

program
  .command("run")
  .option(
    "-c --config <path>",
    "Path to a JSON config file. Defaults to preprint-recommender-config.json in cwd."
  )
  .option(
    "-s --seed-folder <folder>",
    "Folder containing seed papers of interest."
  )
  .option(
    "--arxiv-categories <categories...>",
    "Space-separated list of arXiv categories to fetch papers from (e.g., cs.AI cs.LG)."
  )
  .option(
    "--biorxiv-categories <categories...>",
    "Space-separated list of bioRxiv categories to fetch papers from (e.g., bioinformatics microbiology)."
  )
  .option(
    "-l --look-back <days>",
    "Number of days to look back for papers (default: 1)."
  )
  .option(
    "-o --offset <days>",
    "Number of days to offset the look back period (default: 7)."
  )
  .option(
    "-m --max-results <results>",
    "Maximum number of papers to fetch from arxiv (default: 2000)."
  )
  .option(
    "--embedding-model <model>",
    `Google GenAI embedding model to use (default: ${DEFAULT_EMBEDDING_MODEL}).`
  )
  .option(
    "--min-z-score <z>",
    `Minimum corpus-background z-score required for the primary gate (default: ${DEFAULT_MIN_Z_SCORE}).`
  )
  .option(
    "--floor-percentile <p>",
    `Pairwise seed similarity percentile for the primary cosine floor (default: ${DEFAULT_FLOOR_PERCENTILE}).`
  )
  .option(
    "--rescue-min-z-score <z>",
    `Minimum corpus-background z-score required for the extreme-outlier rescue gate (default: ${DEFAULT_RESCUE_MIN_Z_SCORE}).`
  )
  .option(
    "--rescue-floor-percentile <p>",
    `Pairwise seed similarity percentile for the rescue cosine floor (default: ${DEFAULT_RESCUE_FLOOR_PERCENTILE}).`
  )
  .option(
    "--max-matches-per-seed <n>",
    `Maximum matched preprints kept per seed; 0 disables capping (default: ${DEFAULT_MAX_MATCHES_PER_SEED}).`
  )
  .option(
    "-v --verbose",
    "Enable verbose logging during fetching and embedding."
  )
  .action(async (options) => {
    // Load config from file and merge with CLI options
    const config = getConfig(options);

    const parseFiniteNumber = (
      raw: string | number | undefined,
      fallback: number,
      label: string
    ): number => {
      if (raw === undefined) return fallback;
      const num = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(num)) {
        console.error(`Error: Invalid ${label} value "${raw}". Expected a finite number.`);
        process.exit(1);
      }
      return num;
    };

    const parseNonNegativeInt = (
      raw: string | number | undefined,
      fallback: number,
      label: string
    ): number => {
      const num = parseFiniteNumber(raw, fallback, label);
      if (!Number.isInteger(num) || num < 0) {
        console.error(
          `Error: Invalid ${label} value "${raw}". Expected an integer >= 0.`
        );
        process.exit(1);
      }
      return num;
    };

    // Parsed options with defaults
    const arxivCategories = config.arxivCategories;
    const biorxivCategories = config.biorxivCategories;
    const seedFolder = config.seedFolder;
    const lookBackDays = parseInt(config.lookBackDays ?? "1");
    const offsetDays = parseInt(config.offsetDays ?? "7");
    const maxResults = parseInt(config.maxResults ?? "2000");
    const embeddingModel = config.embeddingModel ?? DEFAULT_EMBEDDING_MODEL;
    const minZScore = parseFiniteNumber(
      config.minZScore,
      DEFAULT_MIN_Z_SCORE,
      "minZScore"
    );
    const floorPercentile = parseFiniteNumber(
      config.floorPercentile,
      DEFAULT_FLOOR_PERCENTILE,
      "floorPercentile"
    );
    if (floorPercentile < 0 || floorPercentile >= 1) {
      console.error(
        `Error: Invalid floorPercentile value "${floorPercentile}". Expected a number in [0, 1).`
      );
      process.exit(1);
    }
    const rescueMinZScore = parseFiniteNumber(
      config.rescueMinZScore,
      DEFAULT_RESCUE_MIN_Z_SCORE,
      "rescueMinZScore"
    );
    const rescueFloorPercentile = parseFiniteNumber(
      config.rescueFloorPercentile,
      DEFAULT_RESCUE_FLOOR_PERCENTILE,
      "rescueFloorPercentile"
    );
    if (rescueFloorPercentile < 0 || rescueFloorPercentile >= 1) {
      console.error(
        `Error: Invalid rescueFloorPercentile value "${rescueFloorPercentile}". Expected a number in [0, 1).`
      );
      process.exit(1);
    }
    const maxMatchesPerSeed = parseNonNegativeInt(
      config.maxMatchesPerSeed,
      DEFAULT_MAX_MATCHES_PER_SEED,
      "maxMatchesPerSeed"
    );
    const verbose = options.verbose ?? false;

    // Validate required options
    if (!seedFolder) {
      console.error(
        "Error: --seed-folder is required (via CLI or config file)."
      );
      process.exit(1);
    }

    // Fetch papers from preprint servers
    // One between arxivCategories and biorxivCategories must be provided
    if (
      (!arxivCategories || arxivCategories.length === 0) &&
      (!biorxivCategories || biorxivCategories.length === 0)
    ) {
      console.error(
        "Error: At least one of --arxiv-categories or --biorxiv-categories must be provided."
      );
      process.exit(1);
    }

    // Stage 1: Fetch papers
    console.log("# Fetching papers from preprint servers");

    // Get days we are fetching papers for
    const [startDay, endDay] = getPreprintDateRange(lookBackDays, offsetDays);
    const startDayStr =
      startDay.getFullYear() +
      "-" +
      String(startDay.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(startDay.getDate()).padStart(2, "0");
    const endDayStr =
      endDay.getFullYear() +
      "-" +
      String(endDay.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(endDay.getDate()).padStart(2, "0");

    console.log(
      `Looking for papers published between ${startDayStr} and ${endDayStr} (included).`
    );
    console.log("\n");

    // Arxiv
    const preprintPapers = await fetchRecentPapersArxiv(
      arxivCategories,
      maxResults,
      lookBackDays,
      offsetDays,
      true, // drop duplicate papers
      verbose
    );
    console.log("\n");

    // Biorxiv
    preprintPapers.push(
      ...(await fetchRecentPapersBiorxiv(
        biorxivCategories,
        lookBackDays,
        offsetDays,
        true, // drop duplicate papers
        verbose
      ))
    );
    console.log("\n");

    console.log(
      `Fetched ${preprintPapers.length} papers from preprint servers in total.`
    );
    console.log("\n");

    // Stage 2: Load seed papers
    console.log("# Loading seed papers");
    const seedPapers = await loadSeedPapers(seedFolder);
    console.log(`Loaded ${seedPapers.length} seed papers.`);
    console.log("\n");

    // Stage 3: Embed papers
    console.log("# Embedding papers using Google GenAI");
    console.log(
      `Using model \`${embeddingModel}\` (batch size: ${DEFAULT_EMBEDDING_BATCH_SIZE}).`
    );
    const sharedTpmWindow: TpmWindowEntry[] = [];

    // Preprints first
    const preprintBar = new cliProgress.SingleBar(
      {},
      cliProgress.Presets.shades_classic
    );
    preprintBar.start(preprintPapers.length, 0);
    const preprintStats: EmbedStats = await embedPapers(preprintPapers, {
      model: embeddingModel,
      batchSize: DEFAULT_EMBEDDING_BATCH_SIZE,
      verbose,
      tpmWindow: sharedTpmWindow,
      onProgress: (done) => preprintBar.update(done),
    });
    preprintBar.stop();
    console.log("✅ Preprints embedded.");
    console.log("\n");

    // Seed papers second
    const seedBar = new cliProgress.SingleBar(
      {},
      cliProgress.Presets.shades_classic
    );
    seedBar.start(seedPapers.length, 0);
    const seedStats: EmbedStats = await embedPapers(seedPapers, {
      model: embeddingModel,
      batchSize: DEFAULT_EMBEDDING_BATCH_SIZE,
      verbose,
      tpmWindow: sharedTpmWindow,
      onProgress: (done) => seedBar.update(done),
    });
    seedBar.stop();
    console.log("✅ Seed papers embedded.");

    const totalEmbedded =
      preprintStats.embeddedPapers + seedStats.embeddedPapers;
    const totalBatches = preprintStats.batchCount + seedStats.batchCount;
    const totalEstTokens =
      preprintStats.estimatedTotalTokens + seedStats.estimatedTotalTokens;
    const peakEstTpm = Math.max(
      preprintStats.peakEstimatedTpm,
      seedStats.peakEstimatedTpm
    );
    const totalRateLimitHits =
      preprintStats.rateLimitHits + seedStats.rateLimitHits;
    const totalRpmRateLimitHits =
      preprintStats.rpmRateLimitHits + seedStats.rpmRateLimitHits;
    const totalTpmRateLimitHits =
      preprintStats.tpmRateLimitHits + seedStats.tpmRateLimitHits;
    const totalPacingWaitSec = Math.round(
      (preprintStats.totalPacingWaitMs + seedStats.totalPacingWaitMs) / 1000
    );
    const totalRetryWaitSec = Math.round(
      (preprintStats.totalRateLimitWaitMs + seedStats.totalRateLimitWaitMs) /
        1000
    );

    console.log(
      `Embedding summary: ${totalEmbedded} papers in ${totalBatches} batches ` +
        `(~${totalEstTokens.toLocaleString("en-US")} est. tokens, ` +
        `peak ~${peakEstTpm.toLocaleString("en-US")} est. tokens/min, ` +
        `pacing wait: ${totalPacingWaitSec}s, ` +
        `retries: ${totalRateLimitHits} [RPM: ${totalRpmRateLimitHits}, TPM: ${totalTpmRateLimitHits}], ` +
        `retry wait: ${totalRetryWaitSec}s).`
    );
    console.log("\n");

    // Stage 4: Similarity matching
    console.log("# Performing similarity matching");
    const matchResult = matchPreprintsWithZScore(preprintPapers, seedPapers, {
      minZScore,
      floorPercentile,
      rescueMinZScore,
      rescueFloorPercentile,
      maxMatchesPerSeed,
    });
    const {
      matches: matchingPapers,
      usedZScore,
      threshold,
      rescueThreshold,
      seedStats: seedBgStats,
    } = matchResult;

    const capLabel = maxMatchesPerSeed > 0 ? `${maxMatchesPerSeed}` : "none";
    if (usedZScore) {
      console.log(
        `Matching mode: z-score (primary: floor p${Math.round(floorPercentile * 100)}=${threshold.toFixed(4)} & z>=${minZScore}; rescue: floor p${Math.round(rescueFloorPercentile * 100)}=${(rescueThreshold ?? threshold).toFixed(4)} & z>=${rescueMinZScore}; max/seed: ${capLabel}).`
      );
      if (verbose) {
        for (const stat of seedBgStats) {
          console.log(
            `  - "${stat.seed.title}": mu=${stat.mean.toFixed(4)}, std=${stat.std.toFixed(4)}, max=${stat.maxSimilarity.toFixed(4)}`
          );
        }
      }
    } else {
      console.log(
        `Matching mode: fallback p90 (threshold: ${threshold.toFixed(4)}, max/seed: ${capLabel}; corpus below z-score minimum).`
      );
    }

    // Print results: matching papers grouped by closest seed paper
    if (matchingPapers.length === 0) {
      console.log("No matching papers found above the similarity threshold.");
    } else {
      console.log("## Matching papers");

      // Group papers by seed title
      const papersBySeed: Record<string, MatchingPaper[]> = {};
      for (const paper of matchingPapers) {
        const seedTitle = paper.closestSeed.title;
        if (!papersBySeed[seedTitle]) {
          papersBySeed[seedTitle] = [];
        }
        papersBySeed[seedTitle].push(paper);
      }

      // Print grouped results
      for (const [seedTitle, papers] of Object.entries(papersBySeed)) {
        console.log(`### Seed: "${seedTitle}"`);
        papers.sort((a, b) => {
          if (a.zScore !== undefined || b.zScore !== undefined) {
            const zDiff = (b.zScore ?? -Infinity) - (a.zScore ?? -Infinity);
            if (zDiff !== 0) return zDiff;
          } else {
            const sDiff = b.rescaledSimilarity - a.rescaledSimilarity;
            if (sDiff !== 0) return sDiff;
          }
          return b.rawSimilarity - a.rawSimilarity;
        });
        for (const paper of papers) {
          const zSuffix =
            paper.zScore !== undefined
              ? ` | z-score: ${paper.zScore.toFixed(2)} (cos: ${paper.rawSimilarity.toFixed(3)})`
              : "";
          console.log(
            `- "${
              paper.title
            }" | similarity above threshold (0-100%): **${paper.rescaledSimilarity.toFixed(
              2
            )}%**${zSuffix} | [link](${paper.link})`
          );
          console.log("\n");
        }
      }
    }
  });

program.parse();
