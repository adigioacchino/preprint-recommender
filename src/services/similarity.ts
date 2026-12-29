import { cosineSimilarity } from "fast-cosine-similarity";
import type { MatchingPaper, PreprintPaper, SeedPaper } from "../types.js";

/** Default minimum corpus-background z-score required for the primary gate. */
export const DEFAULT_MIN_Z_SCORE = 3.5;

/** Default pairwise seed similarity percentile used as the primary cosine floor. */
export const DEFAULT_FLOOR_PERCENTILE = 0.9;

/** Default minimum corpus-background z-score required for the extreme-outlier rescue gate. */
export const DEFAULT_RESCUE_MIN_Z_SCORE = 5.0;

/** Default pairwise seed similarity percentile used as the rescue cosine floor. */
export const DEFAULT_RESCUE_FLOOR_PERCENTILE = 0.75;

/** Default maximum number of matched preprints kept per seed (0 = unlimited). */
export const DEFAULT_MAX_MATCHES_PER_SEED = 5;

/** Default minimum embedded corpus size required before using z-score matching. */
export const DEFAULT_MIN_CORPUS_SIZE_FOR_Z_SCORE = 20;

/** Per-seed background cosine similarity statistics across a preprint batch. */
export interface SeedBackgroundStats {
  seed: SeedPaper;
  mean: number;
  std: number;
  maxSimilarity: number;
}

/** Options controlling dual-regime corpus-background z-score matching. */
export interface ZScoreMatchOptions {
  /** Minimum z-score required for the primary gate (default: 3.5). */
  minZScore?: number;
  /** Pairwise seed similarity percentile for the primary cosine floor (default: 0.9). */
  floorPercentile?: number;
  /** Minimum z-score required for the extreme-outlier rescue gate (default: 5.0). */
  rescueMinZScore?: number;
  /** Pairwise seed similarity percentile for the rescue cosine floor (default: 0.75). */
  rescueFloorPercentile?: number;
  /** Maximum matched preprints kept per seed; 0 disables capping (default: 5). */
  maxMatchesPerSeed?: number;
  /** Minimum embedded preprints required to use z-scoring before p90 fallback (default: 20). */
  minCorpusSize?: number;
}

/** Output returned from {@link matchPreprintsWithZScore}. */
export interface ZScoreMatchResult {
  matches: MatchingPaper[];
  usedZScore: boolean;
  threshold: number;
  rescueThreshold?: number;
  seedStats: SeedBackgroundStats[];
}

function hasEmbedding<T extends { embedding?: number[] }>(
  paper: T
): paper is T & { embedding: number[] } {
  return Array.isArray(paper.embedding) && paper.embedding.length > 0;
}

function rescaleAboveThreshold(similarity: number, threshold: number): number {
  return threshold < 1 ? ((similarity - threshold) / (1 - threshold)) * 100 : 100;
}

function capMatchesPerSeed(
  matches: MatchingPaper[],
  maxMatchesPerSeed: number,
  sortByZScore: boolean
): MatchingPaper[] {
  const bySeed = new Map<string, MatchingPaper[]>();
  for (const match of matches) {
    const key = match.closestSeed.title;
    const list = bySeed.get(key);
    if (list) {
      list.push(match);
    } else {
      bySeed.set(key, [match]);
    }
  }

  const result: MatchingPaper[] = [];
  for (const group of bySeed.values()) {
    group.sort((a, b) => {
      if (sortByZScore) {
        const zDiff = (b.zScore ?? -Infinity) - (a.zScore ?? -Infinity);
        if (zDiff !== 0) return zDiff;
      } else {
        const sDiff = b.rescaledSimilarity - a.rescaledSimilarity;
        if (sDiff !== 0) return sDiff;
      }
      return b.rawSimilarity - a.rawSimilarity;
    });
    const kept =
      maxMatchesPerSeed > 0 ? group.slice(0, maxMatchesPerSeed) : group;
    result.push(...kept);
  }
  return result;
}

/**
 * Finds the seed paper most similar to a given preprint.
 * @param preprint - The preprint paper to find a match for.
 * @param seedPapers - Array of seed papers to compare against.
 * @returns The closest seed paper and similarity score, or null if no match found.
 */
export function getClosestSeed(
  preprint: PreprintPaper,
  seedPapers: SeedPaper[]
): { closestSeed: SeedPaper; similarity: number } | null {
  let closestSeed: SeedPaper | null = null;
  let highestSimilarity = -1;

  // Collect the preprint embedding
  const paperEmbedding = preprint.embedding;
  if (!paperEmbedding) {
    console.warn(
      `Preprint paper "${preprint.title}" has no embedding. Skipping similarity computation.`
    );
    return null; // No embedding available
  }

  // Compute similarity with each seed paper
  // and find the closest one
  for (const seed of seedPapers) {
    if (seed.embedding) {
      const similarity = cosineSimilarity(paperEmbedding, seed.embedding);
      if (similarity > highestSimilarity) {
        highestSimilarity = similarity;
        closestSeed = seed;
      }
    }
  }

  // Return the closest seed paper and its similarity score
  // or null if no seed papers had embeddings
  if (closestSeed) {
    return { closestSeed, similarity: highestSimilarity };
  } else {
    console.warn("No seed papers with embeddings found.");
    return null;
  }
}

/**
 * Computes a similarity threshold based on pairwise similarities between seed papers.
 * Uses the given percentile (default: 0.9, i.e., 90th percentile) of pairwise similarities.
 * @param seedPapers - Array of seed papers with embeddings.
 * @param percentile - Percentile in [0, 1) to select from sorted pairwise similarities (default: 0.9).
 * @returns The computed similarity threshold.
 * @throws Error if fewer than two seed papers have embeddings or percentile is out of range.
 */
export function getSimilarityThreshold(
  seedPapers: SeedPaper[],
  percentile: number = 0.9
): number {
  if (!Number.isFinite(percentile) || percentile < 0 || percentile >= 1) {
    throw new RangeError(
      `Invalid percentile ${percentile}: must be a finite number in [0, 1).`
    );
  }

  // Collect all pairwise similarities
  const similarities: number[] = [];
  for (let i = 0; i < seedPapers.length; i++) {
    for (let j = i + 1; j < seedPapers.length; j++) {
      const emb1 = seedPapers[i].embedding;
      const emb2 = seedPapers[j].embedding;
      if (emb1 && emb2) {
        const sim = cosineSimilarity(emb1, emb2);
        similarities.push(sim);
      }
    }
  }
  if (similarities.length === 0) {
    throw new Error(
      "No pairwise similarities could be computed. Need at least two seed papers with embeddings."
    );
  }

  // Sort similarities and select the requested percentile
  similarities.sort((a, b) => a - b);
  const index = Math.min(
    similarities.length - 1,
    Math.floor(similarities.length * percentile)
  );
  return similarities[index];
}

/**
 * Computes per-seed background cosine similarity statistics (population mean,
 * population standard deviation, and max similarity) over embedded preprints.
 */
export function computeSeedBackgroundStats(
  preprints: PreprintPaper[],
  seedPapers: SeedPaper[]
): SeedBackgroundStats[] {
  const embeddedPreprints = preprints.filter(hasEmbedding);
  const embeddedSeeds = seedPapers.filter(hasEmbedding);
  if (embeddedPreprints.length === 0 || embeddedSeeds.length === 0) {
    return [];
  }

  const n = embeddedPreprints.length;
  return embeddedSeeds.map((seed) => {
    const sims: number[] = new Array(n);
    let sum = 0;
    let maxSimilarity = -Infinity;

    for (let i = 0; i < n; i++) {
      const sim = cosineSimilarity(embeddedPreprints[i].embedding, seed.embedding);
      sims[i] = sim;
      sum += sim;
      if (sim > maxSimilarity) {
        maxSimilarity = sim;
      }
    }

    const mean = sum / n;
    let sqSum = 0;
    for (let i = 0; i < n; i++) {
      const diff = sims[i] - mean;
      sqSum += diff * diff;
    }
    const std = Math.sqrt(sqSum / n);

    return {
      seed,
      mean,
      std,
      maxSimilarity,
    };
  });
}

/**
 * Matches preprints against seed papers using dual-regime corpus-background z-scoring:
 *   1. Primary gate: `cos >= floorPercentile` (default `0.9`) AND `z >= minZScore` (default `3.5`)
 *   2. Rescue gate: `cos >= rescueFloorPercentile` (default `0.75`) AND `z >= rescueMinZScore` (default `5.0`)
 *
 * Preprints passing either gate are assigned to the winning seed with the highest
 * z-score (tie-break: highest raw cosine similarity), rescaled against
 * `Math.min(floorThreshold, rescueFloorThreshold)` so percentages remain non-negative
 * and monotonic with cosine similarity, then capped at `maxMatchesPerSeed` per seed.
 * When fewer than `minCorpusSize` embedded preprints are available, falls back cleanly
 * to legacy global 90th-percentile cosine matching.
 */
export function matchPreprintsWithZScore(
  preprints: PreprintPaper[],
  seedPapers: SeedPaper[],
  options: ZScoreMatchOptions = {}
): ZScoreMatchResult {
  const minZScore = options.minZScore ?? DEFAULT_MIN_Z_SCORE;
  const floorPercentile = options.floorPercentile ?? DEFAULT_FLOOR_PERCENTILE;
  const rescueMinZScore =
    options.rescueMinZScore ?? DEFAULT_RESCUE_MIN_Z_SCORE;
  const rescueFloorPercentile =
    options.rescueFloorPercentile ?? DEFAULT_RESCUE_FLOOR_PERCENTILE;
  const maxMatchesPerSeed =
    options.maxMatchesPerSeed ?? DEFAULT_MAX_MATCHES_PER_SEED;
  const minCorpusSize =
    options.minCorpusSize ?? DEFAULT_MIN_CORPUS_SIZE_FOR_Z_SCORE;

  if (!Number.isFinite(minZScore)) {
    throw new RangeError(
      `Invalid minZScore ${minZScore}: must be a finite number.`
    );
  }
  if (
    !Number.isFinite(floorPercentile) ||
    floorPercentile < 0 ||
    floorPercentile >= 1
  ) {
    throw new RangeError(
      `Invalid floorPercentile ${floorPercentile}: must be a finite number in [0, 1).`
    );
  }
  if (!Number.isFinite(rescueMinZScore)) {
    throw new RangeError(
      `Invalid rescueMinZScore ${rescueMinZScore}: must be a finite number.`
    );
  }
  if (
    !Number.isFinite(rescueFloorPercentile) ||
    rescueFloorPercentile < 0 ||
    rescueFloorPercentile >= 1
  ) {
    throw new RangeError(
      `Invalid rescueFloorPercentile ${rescueFloorPercentile}: must be a finite number in [0, 1).`
    );
  }
  if (!Number.isInteger(maxMatchesPerSeed) || maxMatchesPerSeed < 0) {
    throw new RangeError(
      `Invalid maxMatchesPerSeed ${maxMatchesPerSeed}: must be an integer >= 0.`
    );
  }
  if (!Number.isInteger(minCorpusSize) || minCorpusSize < 1) {
    throw new RangeError(
      `Invalid minCorpusSize ${minCorpusSize}: must be an integer >= 1.`
    );
  }

  const embeddedPreprints = preprints.filter(hasEmbedding);
  const embeddedSeeds = seedPapers.filter(hasEmbedding);

  if (embeddedPreprints.length < minCorpusSize) {
    const threshold = getSimilarityThreshold(embeddedSeeds, 0.9);
    const fallbackMatches: MatchingPaper[] = [];
    for (const preprint of embeddedPreprints) {
      const result = getClosestSeed(preprint, embeddedSeeds);
      if (result && result.similarity >= threshold) {
        fallbackMatches.push({
          ...preprint,
          closestSeed: result.closestSeed,
          rawSimilarity: result.similarity,
          rescaledSimilarity: rescaleAboveThreshold(
            result.similarity,
            threshold
          ),
        });
      }
    }
    return {
      matches: capMatchesPerSeed(fallbackMatches, maxMatchesPerSeed, false),
      usedZScore: false,
      threshold,
      seedStats: [],
    };
  }

  const floorThreshold = getSimilarityThreshold(embeddedSeeds, floorPercentile);
  const rescueFloorThreshold = getSimilarityThreshold(
    embeddedSeeds,
    rescueFloorPercentile
  );
  const rescaleFloor = Math.min(floorThreshold, rescueFloorThreshold);
  const seedStats = computeSeedBackgroundStats(embeddedPreprints, embeddedSeeds);
  const rawMatches: MatchingPaper[] = [];

  for (const preprint of embeddedPreprints) {
    let bestStat: SeedBackgroundStats | null = null;
    let bestZ = -Infinity;
    let bestSim = -Infinity;

    for (const stat of seedStats) {
      const sim = cosineSimilarity(
        preprint.embedding,
        stat.seed.embedding as number[]
      );
      const z = stat.std > 0 ? (sim - stat.mean) / stat.std : 0;
      const passesPrimary = sim >= floorThreshold && z >= minZScore;
      const passesRescue =
        sim >= rescueFloorThreshold && z >= rescueMinZScore;
      if (!passesPrimary && !passesRescue) {
        continue;
      }
      if (z > bestZ || (z === bestZ && sim > bestSim)) {
        bestZ = z;
        bestSim = sim;
        bestStat = stat;
      }
    }

    if (bestStat) {
      rawMatches.push({
        ...preprint,
        closestSeed: bestStat.seed,
        rawSimilarity: bestSim,
        rescaledSimilarity: rescaleAboveThreshold(bestSim, rescaleFloor),
        zScore: bestZ,
        seedMeanSimilarity: bestStat.mean,
        seedStdSimilarity: bestStat.std,
      });
    }
  }

  return {
    matches: capMatchesPerSeed(rawMatches, maxMatchesPerSeed, true),
    usedZScore: true,
    threshold: floorThreshold,
    rescueThreshold: rescueFloorThreshold,
    seedStats,
  };
}
