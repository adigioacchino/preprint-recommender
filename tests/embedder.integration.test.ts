import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

import * as embedderModule from "../src/services/embedder.js";
import type { PreprintPaper } from "../src/types.js";

const hasApiKey = !!process.env.GENAI_API_KEY;

describe("Embedder Service", () => {
  beforeAll(() => {
    if (!hasApiKey) {
      console.warn(
        "⚠️  GENAI_API_KEY not set - using mocked embedder for tests"
      );
      vi.spyOn(embedderModule, "embedPaper").mockImplementation(
        async (paper) => {
          paper.embedding = new Array(3072).fill(0);
        }
      );
      vi.spyOn(embedderModule, "embedPapers").mockImplementation(
        async (papers) => {
          for (const paper of papers) {
            paper.embedding = new Array(3072).fill(0);
          }
          return {
            model: embedderModule.DEFAULT_EMBEDDING_MODEL,
            batchSize: embedderModule.DEFAULT_EMBEDDING_BATCH_SIZE,
            totalPapers: papers.length,
            embeddedPapers: papers.length,
            skippedPapers: 0,
            batchCount: papers.length > 0 ? 1 : 0,
            estimatedTotalTokens: 100,
            peakEstimatedTpm: 100,
            crossedTpmEstimate: false,
            rateLimitHits: 0,
            rpmRateLimitHits: 0,
            tpmRateLimitHits: 0,
            totalPacingWaitMs: 0,
            totalRateLimitWaitMs: 0,
          };
        }
      );
    }
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  it("embed mock paper", async () => {
    const mockPaper: PreprintPaper = {
      title: "A Novel Approach to Machine Learning",
      abstract:
        "This paper presents a novel approach to machine learning that significantly improves performance on benchmark datasets.",
      authors: ["Alice Smith", "Bob Johnson"],
      published: new Date(),
      link: "http://arxiv.org/abs/1234.5678v1",
    };
    await embedderModule.embedPaper(mockPaper, true);
    expect(mockPaper.embedding).toBeDefined();
    expect(Array.isArray(mockPaper.embedding)).toBe(true);
    expect(mockPaper.embedding?.length).toBe(3072);
  });

  it("embeds multiple papers in a single batch with default model", async () => {
    const mockPapers: PreprintPaper[] = [
      {
        title: "Protein Language Models for Structure Prediction",
        abstract:
          "We evaluate scaling behavior of masked protein language models on long-range contact prediction.",
        authors: ["Alice Smith"],
        published: new Date(),
        link: "http://arxiv.org/abs/1234.0001v1",
      },
      {
        title: "Attention Sinks in Sparse Transformers",
        abstract:
          "We investigate how massive activations emerge across layers and affect KV-cache compression.",
        authors: ["Bob Johnson"],
        published: new Date(),
        link: "http://arxiv.org/abs/1234.0002v1",
      },
      {
        title: "Genomic Foundation Models for Regulatory DNA",
        abstract:
          "Long-context sequence models capture enhancer-promoter interactions across kilobases.",
        authors: ["Carol Lee"],
        published: new Date(),
        link: "http://arxiv.org/abs/1234.0003v1",
      },
    ];

    const stats = await embedderModule.embedPapers(mockPapers, {
      model: embedderModule.DEFAULT_EMBEDDING_MODEL,
      verbose: true,
    });

    expect(stats.model).toBe(embedderModule.DEFAULT_EMBEDDING_MODEL);
    expect(stats.batchCount).toBe(1);
    expect(stats.embeddedPapers).toBe(3);
    for (const paper of mockPapers) {
      expect(paper.embedding).toBeDefined();
      expect(Array.isArray(paper.embedding)).toBe(true);
      expect(paper.embedding?.length).toBe(3072);
      expect(paper.embedding?.every((v) => typeof v === "number")).toBe(true);
    }
  });
});
