// arxiv.js, biorxiv.js
export { fetchRecentPapersArxiv } from "./arxiv.js";
export { fetchRecentPapersBiorxiv } from "./biorxiv.js";

// embedder.js
export {
  embedPaper,
  embedPapers,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_EMBEDDING_BATCH_SIZE,
  MAX_EMBEDDING_BATCH_SIZE,
  DEFAULT_MAX_PAPERS_PER_MINUTE,
  FREE_TIER_TPM_LIMIT,
  parseRetryDelayMs,
  classifyRateLimitError,
  type EmbedOptions,
  type EmbedStats,
  type TpmWindowEntry,
} from "./embedder.js";

// load-seed-papers.js
export { loadSeedPapers } from "./load-seed-papers.js";

// similarity.js
export { getClosestSeed, getSimilarityThreshold } from "./similarity.js";
