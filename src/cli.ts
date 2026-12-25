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
  FREE_TIER_TPM_LIMIT,
  type EmbedStats,
  type TpmWindowEntry,
} from "./services/embedder.js";
import { loadSeedPapers } from "./services/load-seed-papers.js";
import {
  getClosestSeed,
  getSimilarityThreshold,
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
    "-v --verbose",
    "Enable verbose logging during fetching and embedding."
  )
  .action(async (options) => {
    // Load config from file and merge with CLI options
    const config = getConfig(options);

    // Parsed options with defaults
    const arxivCategories = config.arxivCategories;
    const biorxivCategories = config.biorxivCategories;
    const seedFolder = config.seedFolder;
    const lookBackDays = parseInt(config.lookBackDays ?? "1");
    const offsetDays = parseInt(config.offsetDays ?? "7");
    const maxResults = parseInt(config.maxResults ?? "2000");
    const embeddingModel = config.embeddingModel ?? DEFAULT_EMBEDDING_MODEL;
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
    const totalTpmRateLimitHits =
      preprintStats.tpmRateLimitHits + seedStats.tpmRateLimitHits;
    const totalWaitSec = Math.round(
      (preprintStats.totalRateLimitWaitMs + seedStats.totalRateLimitWaitMs) /
        1000
    );
    const crossedTpmEstimate =
      preprintStats.crossedTpmEstimate || seedStats.crossedTpmEstimate;

    console.log(
      `Embedding summary: ${totalEmbedded} papers in ${totalBatches} batches ` +
        `(~${totalEstTokens.toLocaleString("en-US")} est. tokens, ` +
        `peak ~${peakEstTpm.toLocaleString("en-US")} est. tokens/min, ` +
        `${totalRateLimitHits} rate-limit retries).`
    );
    if (crossedTpmEstimate || totalRateLimitHits > 0) {
      console.log(
        `> **Warning (30k TPM / rate-limit check):** ` +
          (crossedTpmEstimate
            ? `Estimated throughput crossed the ${FREE_TIER_TPM_LIMIT.toLocaleString("en-US")} TPM free-tier threshold (peak ~${peakEstTpm.toLocaleString("en-US")} est. tokens/min). `
            : "") +
          (totalRateLimitHits > 0
            ? `API returned ${totalRateLimitHits} rate-limit error(s) (TPM-related: ${totalTpmRateLimitHits}, waited ${totalWaitSec}s total).`
            : "No HTTP 429 errors were returned by the API.")
      );
    }
    console.log("\n");

    // Stage 4: Similarity matching
    console.log("# Performing similarity matching");
    // Get thresholds for seed papers
    const similarityThreshold = getSimilarityThreshold(seedPapers);
    if (verbose) {
      console.log(
        `Computed similarity threshold: ${similarityThreshold.toFixed(4)}`
      );
    }

    // Find and display closest seed paper for each preprint
    const matchingPapers: MatchingPaper[] = [];
    for (const preprint of preprintPapers) {
      const result = getClosestSeed(preprint, seedPapers);
      if (result && result.similarity >= similarityThreshold) {
        // Get a 0-100 scale for similarity
        const similarityPercent =
          ((result.similarity - similarityThreshold) /
            (1 - similarityThreshold)) *
          100;

        // Store the matching paper
        matchingPapers.push({
          ...preprint,
          closestSeed: result.closestSeed,
          rawSimilarity: result.similarity,
          rescaledSimilarity: similarityPercent,
        });
      }
    }

    // Print results: matching papers grouped by closest seed paper
    // and sorted by rescaled similarity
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
        // Sort papers by rescaled similarity descending
        papers.sort((a, b) => b.rescaledSimilarity - a.rescaledSimilarity);
        for (const paper of papers) {
          console.log(
            `- "${
              paper.title
            }" | similarity above threshold (0-100%): **${paper.rescaledSimilarity.toFixed(
              2
            )}%** | [link](${paper.link})`
          );
          console.log("\n");
        }
      }
    }
  });

program.parse();
