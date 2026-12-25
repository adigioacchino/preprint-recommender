import { describe, it, expect, vi } from "vitest";
import type { GoogleGenAI } from "@google/genai";

import {
  embedPaper,
  embedPapers,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_EMBEDDING_BATCH_SIZE,
  MAX_EMBEDDING_BATCH_SIZE,
  FREE_TIER_TPM_LIMIT,
  type TpmWindowEntry,
} from "../src/services/embedder.js";
import type { PreprintPaper, SeedPaper } from "../src/types.js";

function makePaper(index: number, abstractLength = 200): PreprintPaper {
  return {
    title: `Paper ${index}`,
    abstract: "a".repeat(abstractLength),
    authors: ["Alice Smith"],
    published: new Date("2026-12-01"),
    link: `http://arxiv.org/abs/2612.${String(index).padStart(5, "0")}v1`,
  };
}

function makeMockClient(
  handler: (params: {
    model: string;
    contents: string[];
    config?: Record<string, unknown>;
  }) => Promise<{ embeddings?: { values?: number[] }[] }>
): { client: GoogleGenAI; embedContent: ReturnType<typeof vi.fn> } {
  const embedContent = vi.fn(handler);
  const client = {
    models: {
      embedContent,
    },
  } as unknown as GoogleGenAI;
  return { client, embedContent };
}

describe("Embedder Service (unit)", () => {
  it("batches 45 papers into 3 calls of sizes 20, 20, 5 and assigns embeddings in order", async () => {
    const papers = Array.from({ length: 45 }, (_, i) => makePaper(i));
    const progressUpdates: [number, number][] = [];

    const { client, embedContent } = makeMockClient(async ({ contents }) => ({
      embeddings: contents.map((text) => {
        const match = /^Paper (\d+)/.exec(text);
        const id = match ? Number(match[1]) : -1;
        return { values: [id, id + 0.5] };
      }),
    }));

    const stats = await embedPapers(papers, {
      client,
      batchSize: DEFAULT_EMBEDDING_BATCH_SIZE,
      onProgress: (completed, total) => progressUpdates.push([completed, total]),
    });

    expect(embedContent).toHaveBeenCalledTimes(3);
    expect(embedContent.mock.calls[0][0].contents).toHaveLength(20);
    expect(embedContent.mock.calls[1][0].contents).toHaveLength(20);
    expect(embedContent.mock.calls[2][0].contents).toHaveLength(5);

    for (let i = 0; i < papers.length; i++) {
      expect(papers[i].embedding).toEqual([i, i + 0.5]);
    }

    expect(stats.model).toBe(DEFAULT_EMBEDDING_MODEL);
    expect(stats.batchSize).toBe(20);
    expect(stats.totalPapers).toBe(45);
    expect(stats.embeddedPapers).toBe(45);
    expect(stats.skippedPapers).toBe(0);
    expect(stats.batchCount).toBe(3);
    expect(stats.rateLimitHits).toBe(0);
    expect(progressUpdates).toEqual([
      [20, 45],
      [40, 45],
      [45, 45],
    ]);
  });

  it("rejects batchSize greater than 20 or less than 1 with RangeError", async () => {
    const papers = [makePaper(1)];
    const { client } = makeMockClient(async ({ contents }) => ({
      embeddings: contents.map(() => ({ values: [1] })),
    }));

    await expect(
      embedPapers(papers, { client, batchSize: MAX_EMBEDDING_BATCH_SIZE + 1 })
    ).rejects.toThrow(RangeError);
    await expect(
      embedPapers(papers, { client, batchSize: 0 })
    ).rejects.toThrow(RangeError);
    await expect(
      embedPapers(papers, { client, batchSize: -5 })
    ).rejects.toThrow(RangeError);
    await expect(
      embedPapers(papers, { client, batchSize: 2.5 })
    ).rejects.toThrow(RangeError);
  });

  it("omits taskType for gemini-embedding-2 and includes CLUSTERING for gemini-embedding-001", async () => {
    const { client: client2, embedContent: embed2 } = makeMockClient(
      async ({ contents }) => ({
        embeddings: contents.map(() => ({ values: [0.1, 0.2] })),
      })
    );
    await embedPapers([makePaper(1)], { client: client2 });
    const call2 = embed2.mock.calls[0][0];
    expect(call2.model).toBe("gemini-embedding-2");
    expect(call2.config).toEqual({ outputDimensionality: 3072 });
    expect("taskType" in (call2.config ?? {})).toBe(false);

    const { client: client1, embedContent: embed1 } = makeMockClient(
      async ({ contents }) => ({
        embeddings: contents.map(() => ({ values: [0.1, 0.2] })),
      })
    );
    await embedPapers([makePaper(1)], {
      client: client1,
      model: "gemini-embedding-001",
    });
    const call1 = embed1.mock.calls[0][0];
    expect(call1.model).toBe("gemini-embedding-001");
    expect(call1.config).toEqual({
      outputDimensionality: 3072,
      taskType: "CLUSTERING",
    });
  });

  it("skips papers that already have embeddings and makes zero calls if all are populated", async () => {
    const seedAlreadyEmbedded: SeedPaper = {
      title: "Already Embedded",
      abstract: "Has vector",
      embedding: [9, 9, 9],
    };
    const needsEmbedding: SeedPaper = {
      title: "Needs Embedding",
      abstract: "Missing vector",
    };

    const { client, embedContent } = makeMockClient(async ({ contents }) => ({
      embeddings: contents.map(() => ({ values: [1, 2, 3] })),
    }));

    const stats = await embedPapers([seedAlreadyEmbedded, needsEmbedding], {
      client,
    });
    expect(embedContent).toHaveBeenCalledTimes(1);
    expect(embedContent.mock.calls[0][0].contents).toHaveLength(1);
    expect(seedAlreadyEmbedded.embedding).toEqual([9, 9, 9]);
    expect(needsEmbedding.embedding).toEqual([1, 2, 3]);
    expect(stats.skippedPapers).toBe(1);
    expect(stats.embeddedPapers).toBe(1);

    const allDoneProgress: [number, number][] = [];
    const { client: clientNone, embedContent: embedNone } = makeMockClient(
      async () => ({ embeddings: [] })
    );
    const noneStats = await embedPapers([seedAlreadyEmbedded], {
      client: clientNone,
      onProgress: (completed, total) => allDoneProgress.push([completed, total]),
    });
    expect(embedNone).not.toHaveBeenCalled();
    expect(noneStats.skippedPapers).toBe(1);
    expect(noneStats.embeddedPapers).toBe(0);
    expect(noneStats.batchCount).toBe(0);
    expect(allDoneProgress).toEqual([[1, 1]]);
  });

  it("tracks rolling 60s estimated TPM and resets window after 60s", async () => {
    let now = 1_000_000;
    const tpmWindow: TpmWindowEntry[] = [];
    // Each paper ~1,000 est. tokens (abstract length 3992 + "Paper X\n\n" ~= 4000 chars)
    const papersBatch1 = Array.from({ length: 20 }, (_, i) =>
      makePaper(i, 3992)
    );
    const papersBatch2 = Array.from({ length: 20 }, (_, i) =>
      makePaper(i + 20, 3992)
    );
    const papersBatch3 = Array.from({ length: 5 }, (_, i) =>
      makePaper(i + 40, 3992)
    );

    const { client } = makeMockClient(async ({ contents }) => ({
      embeddings: contents.map(() => ({ values: [1] })),
    }));

    const stats1 = await embedPapers(papersBatch1, {
      client,
      tpmLimit: FREE_TIER_TPM_LIMIT,
      tpmWindow,
      nowFn: () => now,
    });
    expect(stats1.peakEstimatedTpm).toBeGreaterThan(19_000);
    expect(stats1.peakEstimatedTpm).toBeLessThan(FREE_TIER_TPM_LIMIT);
    expect(stats1.crossedTpmEstimate).toBe(false);

    // 30s later -> still inside 60s window, exceeds 30k TPM
    now += 30_000;
    const stats2 = await embedPapers(papersBatch2, {
      client,
      tpmLimit: FREE_TIER_TPM_LIMIT,
      tpmWindow,
      nowFn: () => now,
    });
    expect(stats2.peakEstimatedTpm).toBeGreaterThan(FREE_TIER_TPM_LIMIT);
    expect(stats2.crossedTpmEstimate).toBe(true);

    // 61s later -> previous entries evicted from rolling 60s window
    now += 61_000;
    const stats3 = await embedPapers(papersBatch3, {
      client,
      tpmLimit: FREE_TIER_TPM_LIMIT,
      tpmWindow,
      nowFn: () => now,
    });
    expect(stats3.peakEstimatedTpm).toBeLessThan(6_000);
    expect(stats3.crossedTpmEstimate).toBe(false);
  });

  it("retries on RESOURCE_EXHAUSTED, 429, and TPM errors with exponential backoff (15s, 30s, 60s)", async () => {
    const waits: number[] = [];
    let attempts = 0;

    const { client } = makeMockClient(async ({ contents }) => {
      attempts++;
      if (attempts === 1) {
        throw new Error("RESOURCE_EXHAUSTED: tokens per minute limit exceeded");
      }
      if (attempts === 2) {
        const err = new Error("Too many requests") as Error & {
          status?: number;
        };
        err.status = 429;
        throw err;
      }
      if (attempts === 3) {
        throw new Error("429 Quota exceeded for TPM metric");
      }
      return {
        embeddings: contents.map(() => ({ values: [42] })),
      };
    });

    const paper = makePaper(1);
    const stats = await embedPapers([paper], {
      client,
      sleepFn: async (ms) => {
        waits.push(ms);
      },
    });

    expect(attempts).toBe(4);
    expect(waits).toEqual([15_000, 30_000, 60_000]);
    expect(stats.rateLimitHits).toBe(3);
    expect(stats.tpmRateLimitHits).toBe(2);
    expect(stats.totalRateLimitWaitMs).toBe(105_000);
    expect(paper.embedding).toEqual([42]);
  });

  it("rethrows non-rate-limit errors immediately without retrying", async () => {
    const sleepFn = vi.fn(async () => {});
    const { client, embedContent } = makeMockClient(async () => {
      throw new Error("INVALID_ARGUMENT: model does not support parameter");
    });

    await expect(
      embedPapers([makePaper(1)], { client, sleepFn })
    ).rejects.toThrow("INVALID_ARGUMENT");
    expect(embedContent).toHaveBeenCalledTimes(1);
    expect(sleepFn).not.toHaveBeenCalled();
  });

  it("throws when response.embeddings is missing or mismatched in length", async () => {
    const { client: clientMissing } = makeMockClient(async () => ({}));
    await expect(
      embedPapers([makePaper(1), makePaper(2)], { client: clientMissing })
    ).rejects.toThrow(/expected 2 embeddings, got 0/);

    const { client: clientMismatch } = makeMockClient(async () => ({
      embeddings: [{ values: [1, 2] }],
    }));
    await expect(
      embedPapers([makePaper(1), makePaper(2)], { client: clientMismatch })
    ).rejects.toThrow(/expected 2 embeddings, got 1/);

    const { client: clientEmptyValues } = makeMockClient(async () => ({
      embeddings: [{ values: [] }],
    }));
    await expect(
      embedPapers([makePaper(1)], { client: clientEmptyValues })
    ).rejects.toThrow(/Missing embedding values/);
  });

  it("keeps single-paper embedPaper wrapper working", async () => {
    const paper = makePaper(7);
    const { client, embedContent } = makeMockClient(async ({ contents }) => ({
      embeddings: contents.map(() => ({ values: [7, 8, 9] })),
    }));

    await embedPaper(paper, false, { client });
    expect(embedContent).toHaveBeenCalledTimes(1);
    expect(paper.embedding).toEqual([7, 8, 9]);
  });
});
