import { describe, it, expect } from "vitest";
import {
  DEFAULT_FLOOR_PERCENTILE,
  DEFAULT_MAX_MATCHES_PER_SEED,
  DEFAULT_MIN_Z_SCORE,
  DEFAULT_RESCUE_FLOOR_PERCENTILE,
  DEFAULT_RESCUE_MIN_Z_SCORE,
  computeSeedBackgroundStats,
  getClosestSeed,
  getSimilarityThreshold,
  matchPreprintsWithZScore,
} from "../src/services/similarity.js";
import type { PreprintPaper, SeedPaper } from "../src/types.js";

// Helper to create mock embeddings (unit vectors for predictable cosine similarity)
function createMockEmbedding(values: number[]): number[] {
  // Normalize to unit vector
  const magnitude = Math.sqrt(values.reduce((sum, v) => sum + v * v, 0));
  return values.map((v) => v / magnitude);
}

describe("getClosestSeed", () => {
  const mockSeedPapers: SeedPaper[] = [
    {
      title: "Seed Paper A",
      abstract: "About topic A",
      embedding: createMockEmbedding([1, 0, 0]),
    },
    {
      title: "Seed Paper B",
      abstract: "About topic B",
      embedding: createMockEmbedding([0, 1, 0]),
    },
    {
      title: "Seed Paper C",
      abstract: "About topic C",
      embedding: createMockEmbedding([0, 0, 1]),
    },
  ];

  it("should find the closest seed paper", () => {
    const preprint: PreprintPaper = {
      title: "Test Preprint",
      abstract: "Test abstract",
      authors: ["Author 1"],
      published: new Date(),
      link: "https://example.com",
      embedding: createMockEmbedding([1, 0.1, 0]), // Close to Seed A
    };

    const result = getClosestSeed(preprint, mockSeedPapers);

    expect(result).not.toBeNull();
    expect(result?.closestSeed.title).toBe("Seed Paper A");
    expect(result?.similarity).toBeGreaterThan(0.9);
  });

  it("should return correct similarity for exact match", () => {
    const preprint: PreprintPaper = {
      title: "Test Preprint",
      abstract: "Test abstract",
      authors: ["Author 1"],
      published: new Date(),
      link: "https://example.com",
      embedding: createMockEmbedding([0, 1, 0]), // Exact match with Seed B
    };

    const result = getClosestSeed(preprint, mockSeedPapers);

    expect(result).not.toBeNull();
    expect(result?.closestSeed.title).toBe("Seed Paper B");
    expect(result?.similarity).toBeCloseTo(1.0, 5);
  });

  it("should return null when preprint has no embedding", () => {
    const preprint: PreprintPaper = {
      title: "Test Preprint",
      abstract: "Test abstract",
      authors: ["Author 1"],
      published: new Date(),
      link: "https://example.com",
    };

    const result = getClosestSeed(preprint, mockSeedPapers);

    expect(result).toBeNull();
  });

  it("should return null when no seed papers have embeddings", () => {
    const preprint: PreprintPaper = {
      title: "Test Preprint",
      abstract: "Test abstract",
      authors: ["Author 1"],
      published: new Date(),
      link: "https://example.com",
      embedding: createMockEmbedding([1, 0, 0]),
    };

    const seedsWithoutEmbeddings: SeedPaper[] = [
      { title: "Seed 1", abstract: "Abstract 1" },
      { title: "Seed 2", abstract: "Abstract 2" },
    ];

    const result = getClosestSeed(preprint, seedsWithoutEmbeddings);

    expect(result).toBeNull();
  });

  it("should skip seed papers without embeddings", () => {
    const preprint: PreprintPaper = {
      title: "Test Preprint",
      abstract: "Test abstract",
      authors: ["Author 1"],
      published: new Date(),
      link: "https://example.com",
      embedding: createMockEmbedding([0, 0, 1]), // Close to Seed C
    };

    const mixedSeeds: SeedPaper[] = [
      { title: "Seed No Emb", abstract: "No embedding" },
      ...mockSeedPapers,
    ];

    const result = getClosestSeed(preprint, mixedSeeds);

    expect(result).not.toBeNull();
    expect(result?.closestSeed.title).toBe("Seed Paper C");
  });
});

describe("getSimilarityThreshold", () => {
  it("should compute 10th percentile of pairwise similarities", () => {
    // Create seed papers with known embeddings
    const seedPapers: SeedPaper[] = [
      {
        title: "Seed 1",
        abstract: "Abstract",
        embedding: createMockEmbedding([1, 0, 0]),
      },
      {
        title: "Seed 2",
        abstract: "Abstract",
        embedding: createMockEmbedding([0, 1, 0]),
      },
      {
        title: "Seed 3",
        abstract: "Abstract",
        embedding: createMockEmbedding([0, 0, 1]),
      },
      {
        title: "Seed 4",
        abstract: "Abstract",
        embedding: createMockEmbedding([1, 1, 0]),
      },
    ];

    const threshold = getSimilarityThreshold(seedPapers);

    // With 4 papers, we have 6 pairwise similarities
    // 90% of 6 = 5.4, floor = 5, so threshold is the second highest similarity
    expect(threshold).toBeGreaterThanOrEqual(0);
    expect(threshold).toBeLessThanOrEqual(1);
    expect(threshold).toBeCloseTo(1 / Math.sqrt(2), 4); // Similarity between [1,0,0] and [1,1,0]
  });

  it("should throw error when no seed papers have embeddings", () => {
    const seedPapers: SeedPaper[] = [
      { title: "Seed 1", abstract: "Abstract" },
      { title: "Seed 2", abstract: "Abstract" },
    ];

    expect(() => getSimilarityThreshold(seedPapers)).toThrow(
      "No pairwise similarities could be computed"
    );
  });

  it("should throw error when only one seed paper has embedding", () => {
    const seedPapers: SeedPaper[] = [
      {
        title: "Seed 1",
        abstract: "Abstract",
        embedding: createMockEmbedding([1, 0, 0]),
      },
      { title: "Seed 2", abstract: "Abstract" },
    ];

    expect(() => getSimilarityThreshold(seedPapers)).toThrow(
      "No pairwise similarities could be computed"
    );
  });

  it("should throw error for empty seed papers array", () => {
    expect(() => getSimilarityThreshold([])).toThrow(
      "No pairwise similarities could be computed"
    );
  });

  it("should compute correct threshold for similar papers", () => {
    // Create papers that are all similar to each other
    const seedPapers: SeedPaper[] = [
      {
        title: "Seed 1",
        abstract: "Abstract",
        embedding: createMockEmbedding([1, 0.9, 0.8]),
      },
      {
        title: "Seed 2",
        abstract: "Abstract",
        embedding: createMockEmbedding([0.9, 1, 0.85]),
      },
      {
        title: "Seed 3",
        abstract: "Abstract",
        embedding: createMockEmbedding([0., 0.4, -0.2]),
      },
    ];

    const threshold = getSimilarityThreshold(seedPapers);

    // First two papers are similar, so threshold should be high
    expect(threshold).toBeGreaterThan(0.9);
  });

  it("should support custom percentile values and reject invalid ones", () => {
    const seedPapers: SeedPaper[] = [
      { title: "S1", abstract: "A", embedding: createMockEmbedding([1, 0, 0]) },
      { title: "S2", abstract: "A", embedding: createMockEmbedding([0, 1, 0]) },
      { title: "S3", abstract: "A", embedding: createMockEmbedding([0, 0, 1]) },
      { title: "S4", abstract: "A", embedding: createMockEmbedding([1, 1, 0]) },
    ];
    // Sorted pairwise sims: [0, 0, 0, 0, 1/sqrt(2), 1/sqrt(2)]
    expect(getSimilarityThreshold(seedPapers, 0.5)).toBeCloseTo(0, 5);
    expect(getSimilarityThreshold(seedPapers, 0.75)).toBeCloseTo(
      1 / Math.sqrt(2),
      4
    );
    expect(() => getSimilarityThreshold(seedPapers, -0.1)).toThrow(RangeError);
    expect(() => getSimilarityThreshold(seedPapers, 1)).toThrow(RangeError);
  });
});

function makePreprint(
  title: string,
  embedding: number[],
  link = `https://example.com/${encodeURIComponent(title)}`
): PreprintPaper {
  return {
    title,
    abstract: `Abstract for ${title}`,
    authors: ["Alice"],
    published: new Date("2026-12-18T12:00:00Z"),
    link,
    embedding: createMockEmbedding(embedding),
  };
}

describe("computeSeedBackgroundStats", () => {
  it("computes population mean, std, and max cosine similarity per seed", () => {
    const seeds: SeedPaper[] = [
      {
        title: "Seed X",
        abstract: "A",
        embedding: createMockEmbedding([1, 0]),
      },
    ];
    const preprints: PreprintPaper[] = [
      makePreprint("P1", [1, 0]), // cos = 1
      makePreprint("P2", [0, 1]), // cos = 0
      makePreprint("P3", [1, 0]), // cos = 1
      makePreprint("P4", [0, 1]), // cos = 0
    ];

    const stats = computeSeedBackgroundStats(preprints, seeds);
    expect(stats).toHaveLength(1);
    expect(stats[0].mean).toBeCloseTo(0.5, 5);
    expect(stats[0].std).toBeCloseTo(0.5, 5);
    expect(stats[0].maxSimilarity).toBeCloseTo(1.0, 5);
  });
});

describe("matchPreprintsWithZScore", () => {
  it("exports expected empirical defaults", () => {
    expect(DEFAULT_MIN_Z_SCORE).toBe(3.5);
    expect(DEFAULT_FLOOR_PERCENTILE).toBe(0.9);
    expect(DEFAULT_RESCUE_MIN_Z_SCORE).toBe(5.0);
    expect(DEFAULT_RESCUE_FLOOR_PERCENTILE).toBe(0.75);
    expect(DEFAULT_MAX_MATCHES_PER_SEED).toBe(5);
  });

  it("rejects mediocre hub matches and surfaces sharp niche outliers", () => {
    // 2D unit vectors with positive similarities:
    // Seed Hub sits near the bulk (~cos 0.90), Seed Niche is far from the bulk (~cos 0.20)
    const seedHub: SeedPaper = {
      title: "Hub Seed",
      abstract: "Broad LLM hub",
      embedding: createMockEmbedding([1, 0, 0]),
    };
    const seedNiche: SeedPaper = {
      title: "Niche Seed",
      abstract: "Phage specificity",
      embedding: createMockEmbedding([0, 1, 0]),
    };
    const seeds = [seedHub, seedNiche];

    // Background: 20 papers clustered near Hub ([0.95, 0.1, 0.29]) with slight spread
    const preprints: PreprintPaper[] = [];
    for (let i = 0; i < 20; i++) {
      const jitter = (i % 5) * 0.03 - 0.06;
      preprints.push(makePreprint(`CS-${i}`, [0.92, 0.15 + jitter, 0.35]));
    }
    // Mediocre Hub paper: high raw cos (~0.995), but barely above Hub mean (~0.93)
    preprints.push(makePreprint("Hub Mediocre", [0.995, 0.05, 0.05]));
    // Sharp Niche outlier: lower raw cos (~0.88), but massive z-score above Niche mean (~0.15)
    preprints.push(makePreprint("Phage Outlier", [0.47, 0.88, 0.0]));

    const result = matchPreprintsWithZScore(preprints, seeds, {
      minZScore: 3.0,
      floorPercentile: 0.5, // floor = 0 so we isolate z-score behavior cleanly
      minCorpusSize: 20,
      maxMatchesPerSeed: 5,
    });

    expect(result.usedZScore).toBe(true);
    const titles = result.matches.map((m) => m.title);
    expect(titles).toContain("Phage Outlier");
    expect(titles).not.toContain("Hub Mediocre");
    const phageMatch = result.matches.find((m) => m.title === "Phage Outlier");
    expect(phageMatch?.closestSeed.title).toBe("Niche Seed");
    expect(phageMatch?.zScore).toBeGreaterThan(3.0);
  });

  it("assigns a preprint passing both gates to the seed with higher z-score", () => {
    const seedA: SeedPaper = {
      title: "Seed A (dense)",
      abstract: "A",
      embedding: createMockEmbedding([1, 0, 0]),
    };
    const seedB: SeedPaper = {
      title: "Seed B (niche)",
      abstract: "B",
      embedding: createMockEmbedding([0.2, 0.98, 0]),
    };
    const preprints: PreprintPaper[] = [];
    for (let i = 0; i < 20; i++) {
      preprints.push(makePreprint(`BG-${i}`, [0.92, 0.15, i % 2 === 0 ? 0.36 : 0.34]));
    }
    // Slightly higher raw cosine to Seed A (~0.85) than Seed B (~0.75),
    // but far stronger z-score for Seed B whose background mean is much lower.
    preprints.push(makePreprint("Cross-domain Paper", [0.82, 0.57, 0.0]));

    const result = matchPreprintsWithZScore(preprints, [seedA, seedB], {
      minZScore: 2.0,
      floorPercentile: 0.5,
      minCorpusSize: 20,
    });

    const match = result.matches.find((m) => m.title === "Cross-domain Paper");
    expect(match).toBeDefined();
    expect(match?.closestSeed.title).toBe("Seed B (niche)");
  });

  it("enforces cosine floor to block false positives on empty-domain days", () => {
    const seedA: SeedPaper = {
      title: "Seed A",
      abstract: "A",
      embedding: createMockEmbedding([1, 0, 0]),
    };
    const seedB: SeedPaper = {
      title: "Seed B",
      abstract: "B",
      embedding: createMockEmbedding([0.8, 0.6, 0]), // pairwise sim = 0.8
    };
    const preprints: PreprintPaper[] = [];
    for (let i = 0; i < 20; i++) {
      preprints.push(makePreprint(`CS-${i}`, [0.0, 0.0, 1.0]));
    }
    // Slight nudge toward Seed A: huge z-score, but raw cos (~0.50) < floor (0.80)
    preprints.push(makePreprint("Weak Outlier", [0.5, 0.0, 0.866]));

    const result = matchPreprintsWithZScore(preprints, [seedA, seedB], {
      minZScore: 2.5,
      floorPercentile: 0.75,
      minCorpusSize: 20,
    });

    expect(result.threshold).toBeCloseTo(0.8, 4);
    expect(result.matches).toHaveLength(0);
  });

  it("caps matches per seed by z-score descending and allows disabling cap with 0", () => {
    const seedA: SeedPaper = {
      title: "Seed A",
      abstract: "A",
      embedding: createMockEmbedding([1, 0, 0]),
    };
    const seedB: SeedPaper = {
      title: "Seed B",
      abstract: "B",
      embedding: createMockEmbedding([0, 1, 0]),
    };
    const preprints: PreprintPaper[] = [];
    for (let i = 0; i < 25; i++) {
      preprints.push(makePreprint(`BG-${i}`, [0.0, 0.0, 1.0]));
    }
    preprints.push(makePreprint("Outlier 1", [0.8, 0.0, 0.6]));
    preprints.push(makePreprint("Outlier 2", [0.9, 0.0, 0.436]));
    preprints.push(makePreprint("Outlier 3", [0.99, 0.0, 0.141]));

    const capped = matchPreprintsWithZScore(preprints, [seedA, seedB], {
      minZScore: 2.0,
      floorPercentile: 0.5,
      maxMatchesPerSeed: 2,
      minCorpusSize: 20,
    });
    expect(capped.matches).toHaveLength(2);
    expect(capped.matches.map((m) => m.title)).toEqual([
      "Outlier 3",
      "Outlier 2",
    ]);

    const uncapped = matchPreprintsWithZScore(preprints, [seedA, seedB], {
      minZScore: 2.0,
      floorPercentile: 0.5,
      maxMatchesPerSeed: 0,
      minCorpusSize: 20,
    });
    expect(uncapped.matches).toHaveLength(3);
  });

  it("falls back to legacy p90 matching when corpus is smaller than minCorpusSize", () => {
    const seeds: SeedPaper[] = [
      { title: "S1", abstract: "A", embedding: createMockEmbedding([1, 0, 0]) },
      { title: "S2", abstract: "A", embedding: createMockEmbedding([0.9, 0.436, 0]) },
    ];
    const preprints: PreprintPaper[] = [
      makePreprint("Close Match", [1, 0.05, 0]),
      makePreprint("Far Paper", [0, 0, 1]),
    ];

    const result = matchPreprintsWithZScore(preprints, seeds, {
      minCorpusSize: 20,
    });

    expect(result.usedZScore).toBe(false);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].title).toBe("Close Match");
    expect(result.matches[0].zScore).toBeUndefined();
  });

  it("applies dual-regime filtering (primary p90 + extreme-outlier rescue)", () => {
    // 4D unit seeds with 6 pairwise cosines: [0, 0, 0, 0.736, 0.80, 0.92]
    // => p75 = 0.80 (index 4), p90 = 0.92 (index 5)
    const seeds: SeedPaper[] = [
      { title: "S0", abstract: "A", embedding: createMockEmbedding([1, 0, 0, 0]) },
      { title: "S1", abstract: "A", embedding: createMockEmbedding([0.8, 0.6, 0, 0]) },
      { title: "S2", abstract: "A", embedding: createMockEmbedding([0.92, 0, 0.3919, 0]) },
      { title: "S3", abstract: "A", embedding: createMockEmbedding([0, 0, 0, 1]) },
    ];
    const p75 = getSimilarityThreshold(seeds, 0.75);
    const p90 = getSimilarityThreshold(seeds, 0.9);
    expect(p75).toBeCloseTo(0.8, 3);
    expect(p90).toBeCloseTo(0.92, 3);

    // 200 background papers so:
    // - S0 has mu ~ 0.24, std ~ 0.14 (so cos=0.85 -> z~4.3 in [3.5, 5.0), cos=0.96 -> z~5.1)
    // - S1 has mu ~ 0.24, std ~ 0.012 (tight low-baseline niche seed -> rescue triggers at cos >= 0.80)
    const preprints: PreprintPaper[] = [];
    for (let i = 0; i < 200; i++) {
      const highX = i % 2 === 0;
      const x = highX ? 0.38 : 0.1;
      const yJitter = i % 4 < 2 ? 0.02 : -0.02;
      const y = (0.24 - 0.8 * x) / 0.6 + yJitter;
      const d = Math.sqrt(Math.max(0, 1 - x * x - y * y));
      preprints.push(makePreprint(`BG-${i}`, [x, y, 0, d]));
    }
    // Primary gate hit: cos(S0) = 0.96 >= 0.92 (p90), z(S0) >= 3.5 (and cos(S1) = 0.768 < 0.80)
    preprints.push(makePreprint("Primary Hit", [0.96, 0, 0, 0.28]));
    // Moderate drop: cos(S0) = 0.85 in [p75, p90), z(S0) ~ 4.3 in [3.5, 5.0)
    preprints.push(makePreprint("Moderate Drop", [0.85, 0, 0, 0.5268]));
    // Rescue gate hit: cos(S1) = 0.84 in [p75, p90), z(S1) >> 5.0
    preprints.push(makePreprint("Rescue Hit", [0.42, 0.84, 0, 0.3435]));
    // Sub-floor outlier: cos(S1) = 0.744 < 0.80 (p75), z(S1) >> 5.0
    preprints.push(makePreprint("Sub-floor Outlier", [0.3, 0.84, 0, 0.452]));

    const result = matchPreprintsWithZScore(preprints, seeds);
    expect(result.usedZScore).toBe(true);
    expect(result.threshold).toBeCloseTo(p90, 4);
    expect(result.rescueThreshold).toBeCloseTo(p75, 4);

    const byTitle = new Map(result.matches.map((m) => [m.title, m]));
    expect(byTitle.has("Primary Hit")).toBe(true);
    expect(byTitle.has("Rescue Hit")).toBe(true);
    expect(byTitle.has("Moderate Drop")).toBe(false);
    expect(byTitle.has("Sub-floor Outlier")).toBe(false);

    const primaryMatch = byTitle.get("Primary Hit");
    expect(primaryMatch?.closestSeed.title).toBe("S0");
    expect(primaryMatch?.rawSimilarity).toBeGreaterThanOrEqual(p90);
    expect(primaryMatch?.rescaledSimilarity).toBeGreaterThanOrEqual(0);

    const rescueMatch = byTitle.get("Rescue Hit");
    expect(rescueMatch?.closestSeed.title).toBe("S1");
    expect(rescueMatch?.zScore).toBeGreaterThanOrEqual(5.0);
    expect(rescueMatch?.rawSimilarity).toBeLessThan(p90);
    expect(rescueMatch?.rawSimilarity).toBeGreaterThanOrEqual(p75);
    expect(rescueMatch?.rescaledSimilarity).toBeGreaterThanOrEqual(0);
    expect(rescueMatch?.rescaledSimilarity).toBeLessThan(
      primaryMatch?.rescaledSimilarity ?? Infinity
    );
  });

  it("throws RangeError on invalid options", () => {
    const seeds: SeedPaper[] = [
      { title: "S1", abstract: "A", embedding: createMockEmbedding([1, 0]) },
      { title: "S2", abstract: "A", embedding: createMockEmbedding([0, 1]) },
    ];
    expect(() =>
      matchPreprintsWithZScore([], seeds, { minZScore: Number.NaN })
    ).toThrow(RangeError);
    expect(() =>
      matchPreprintsWithZScore([], seeds, { floorPercentile: 1.0 })
    ).toThrow(RangeError);
    expect(() =>
      matchPreprintsWithZScore([], seeds, { rescueMinZScore: Number.NaN })
    ).toThrow(RangeError);
    expect(() =>
      matchPreprintsWithZScore([], seeds, { rescueFloorPercentile: -0.1 })
    ).toThrow(RangeError);
    expect(() =>
      matchPreprintsWithZScore([], seeds, { rescueFloorPercentile: 1.0 })
    ).toThrow(RangeError);
    expect(() =>
      matchPreprintsWithZScore([], seeds, { maxMatchesPerSeed: -1 })
    ).toThrow(RangeError);
    expect(() =>
      matchPreprintsWithZScore([], seeds, { minCorpusSize: 0 })
    ).toThrow(RangeError);
  });
});
