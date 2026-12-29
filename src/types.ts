/**
 * Represents a preprint paper fetched from arXiv or bioRxiv.
 */
export interface PreprintPaper {
  /** The title of the paper. */
  title: string;
  /** The abstract/summary of the paper. */
  abstract: string;
  /** List of author names. */
  authors: string[];
  /** The publication/submission date. */
  published: Date;
  /** URL link to the paper. */
  link: string;
  /** Embedding vector for similarity computations (populated after embedding). */
  embedding?: number[];
}

/**
 * Represents a seed paper used as a reference for finding similar preprints.
 */
export interface SeedPaper {
  /** The title of the seed paper. */
  title: string;
  /** The abstract/summary of the seed paper. */
  abstract: string;
  /** Embedding vector for similarity computations (populated after embedding). */
  embedding?: number[];
}

/**
 * A preprint paper that matched a seed paper based on similarity threshold.
 */
export interface MatchingPaper extends PreprintPaper {
  /** The seed paper this preprint is most similar to. */
  closestSeed: SeedPaper;
  /** Raw cosine similarity score (0-1). */
  rawSimilarity: number;
  /** Rescaled similarity as a percentage (0-100) above threshold. */
  rescaledSimilarity: number;
  /** Per-seed corpus-background z-score when z-score matching is active. */
  zScore?: number;
  /** Background mean cosine similarity for `closestSeed` across the batch. */
  seedMeanSimilarity?: number;
  /** Background std cosine similarity for `closestSeed` across the batch. */
  seedStdSimilarity?: number;
}

/**
 * Configuration options for the preprint-recommender CLI.
 * Can be specified via config file or CLI arguments.
 */
export interface ConfigOptions {
  /** Folder containing seed paper JSON files. */
  seedFolder?: string;
  /** List of arXiv categories to fetch papers from (e.g., ["cs.AI", "cs.LG"]). */
  arxivCategories?: string[];
  /** List of bioRxiv categories to fetch papers from (e.g., ["bioinformatics"]). */
  biorxivCategories?: string[];
  /** Number of days to look back for recent papers. */
  lookBackDays?: string;
  /** Number of days to offset the look back period. */
  offsetDays?: string;
  /** Maximum number of papers to fetch from arXiv per category. */
  maxResults?: string;
  /** Google GenAI embedding model to use (e.g., "gemini-embedding-2"). */
  embeddingModel?: string;
  /** Minimum corpus-background z-score required for the primary gate (default: 3.5). */
  minZScore?: string | number;
  /** Pairwise seed similarity percentile used as the primary cosine floor (default: 0.9). */
  floorPercentile?: string | number;
  /** Minimum corpus-background z-score required for the extreme-outlier rescue gate (default: 5.0). */
  rescueMinZScore?: string | number;
  /** Pairwise seed similarity percentile used as the rescue cosine floor (default: 0.75). */
  rescueFloorPercentile?: string | number;
  /** Maximum matched preprints kept per seed (default: 5; 0 = unlimited). */
  maxMatchesPerSeed?: string | number;
  /** Whether to enable verbose logging during fetching and embedding. */
  verbose?: boolean;
}
