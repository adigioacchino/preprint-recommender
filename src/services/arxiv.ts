import { XMLParser } from "fast-xml-parser";

import type { PreprintPaper } from "../types.js";
import { getPreprintDateRange } from "../utils/date.js";
import { fetchWithRetry } from "../utils/fetch.js";

/**
 * Formats a Date as `YYYYMMDDHHmm` in UTC for arXiv `submittedDate` range queries.
 */
export function formatArxivSubmittedDateUtc(date: Date): string {
  return (
    String(date.getUTCFullYear()) +
    String(date.getUTCMonth() + 1).padStart(2, "0") +
    String(date.getUTCDate()).padStart(2, "0") +
    String(date.getUTCHours()).padStart(2, "0") +
    String(date.getUTCMinutes()).padStart(2, "0")
  );
}

/**
 * Formats a Date as `yyyy-mm-dd` in local time for consistent logging.
 */
function formatLocalDate(date: Date): string {
  return (
    date.getFullYear() +
    "-" +
    String(date.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(date.getDate()).padStart(2, "0")
  );
}

/**
 * Fetches recent papers from a single arXiv category.
 * @param category - The arXiv category to fetch papers from (e.g., "cs.AI").
 * @param maxResults - Maximum number of papers to fetch (default: 2000).
 * @param lookBackDays - Number of days to look back for recent papers (default: 1).
 * @param offsetDays - Number of days to offset the look back period (default: 7).
 * @param verbose - Whether to log messages during fetching (default: false).
 * @returns Array of preprint papers from the specified category.
 */
export async function fetchRecentPapersArxivArxivCategory(
  category: string,
  maxResults: number = 2_000,
  lookBackDays: number = 1,
  offsetDays: number = 7,
  verbose: boolean = false
): Promise<PreprintPaper[]> {
  if (verbose) {
    console.log(
      `Fetching papers uploaded to Arxiv in the last ${lookBackDays} days ` +
        `with an offset of ${offsetDays} days for category: ${category}...`
    );
  }
  // Compute date range before querying so filtering happens server-side
  const [startDay, endDay] = getPreprintDateRange(lookBackDays, offsetDays);
  const startQueryStr = formatArxivSubmittedDateUtc(startDay);
  // Pad +1 minute so 23:59:00–23:59:59.999 is not clipped by minute granularity;
  // exact client-side filtering below enforces [startDay, endDay].
  const endQueryStr = formatArxivSubmittedDateUtc(
    new Date(endDay.getTime() + 60_000)
  );

  // Arxiv API query
  // Sorting rules
  const sortBy = "submittedDate";
  const sortOrder = "descending";
  // Put together the full URL
  const arxivUrl =
    `https://export.arxiv.org/api/query?search_query=cat:${category}` +
    `+AND+submittedDate:[${startQueryStr}+TO+${endQueryStr}]` +
    `&start=0&max_results=${maxResults}&sortBy=${sortBy}&sortOrder=${sortOrder}`;

  // Await the HTTP request and response (retries transient errors, throws on failure)
  const arxivResponse = await fetchWithRetry(arxivUrl, { verbose });
  const arxivXmlData = await arxivResponse.text();

  // Parse XML to JSON
  // Arxiv returns Atom XML. We use a library to convert it to a JS Object.
  const parser = new XMLParser({
    ignoreAttributes: false, // We might need attributes later
    attributeNamePrefix: "",
  });
  const parsed = parser.parse(arxivXmlData);

  if (!parsed || typeof parsed !== "object" || !parsed.feed) {
    throw new Error(
      `Unexpected arXiv XML response for category ${category}: missing feed element`
    );
  }

  const rawEntry = parsed.feed.entry;
  if (rawEntry === undefined || rawEntry === null) {
    if (verbose) {
      console.log(`No papers found from Arxiv in category ${category}.`);
    }
    return [];
  }

  // Handle "The Array Quirk"
  // If there is only 1 result, the parser returns a single Object.
  // If there are multiple, it returns an Array.
  // We force it into an array to be safe.
  const entries = Array.isArray(rawEntry) ? rawEntry : [rawEntry];
  if (entries.length >= maxResults) {
    console.warn(
      `Warning: arXiv returned ${entries.length} entries for category ${category} (maxResults=${maxResults}); results may be truncated.`
    );
  }

  // Clean and Map the Data
  // We transform the raw API data into our clean "PreprintPaper" format.
  const cleanPapers: PreprintPaper[] = entries.map((entry) => ({
    id: entry.id,
    title: entry.title.replace(/\n/g, " ").trim(), // Remove newlines and trim spaces
    abstract: entry.summary.replace(/\n/g, " ").trim(), // Remove newlines and trim spaces
    // Authors can be missing, a single object, or an array, convert accordingly
    authors: !entry.author
      ? []
      : Array.isArray(entry.author)
        ? entry.author.map((author: { name: string }) => author.name)
        : [entry.author.name],
    // Convert published string to Date object
    published: new Date(entry.published),
    link: entry.id,
  }));

  // Log date range for filtering in local time
  if (verbose) {
    console.log(
      `Filtering papers published between ${formatLocalDate(startDay)} and ${formatLocalDate(endDay)}.`
    );
  }

  // Filter papers within the date range (inclusive of startDay and endDay)
  const recentPapers = cleanPapers.filter(
    (paper) => paper.published >= startDay && paper.published <= endDay
  );

  if (verbose) {
    console.log(
      `Fetched ${recentPapers.length} recent papers from Arxiv in category ${category}.`
    );
  }

  return recentPapers;
}

/**
 * Fetches recent papers from multiple arXiv categories.
 * @param categories - Array of arXiv categories to fetch papers from.
 * @param maxResults - Maximum number of papers to fetch per category (default: 2000).
 * @param lookBackDays - Number of days to look back for recent papers (default: 1).
 * @param offsetDays - Number of days to offset the look back period (default: 7).
 * @param dropDuplicatePapers - Whether to remove duplicate papers across categories (default: true).
 * @param verbose - Whether to log messages during fetching (default: false).
 * @returns Array of unique preprint papers from all specified categories.
 */
export async function fetchRecentPapersArxiv(
  categories: string[],
  maxResults: number = 2_000,
  lookBackDays: number = 1,
  offsetDays: number = 7,
  dropDuplicatePapers: boolean = true,
  verbose: boolean = false
): Promise<PreprintPaper[]> {
  let allPapers: PreprintPaper[] = [];
  for (let i = 0; i < categories.length; i++) {
    const papers = await fetchRecentPapersArxivArxivCategory(
      categories[i],
      maxResults,
      lookBackDays,
      offsetDays,
      verbose
    );
    allPapers = allPapers.concat(papers);
    // Sleep for 3 seconds between categories to avoid hitting rate limits
    if (i < categories.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }

  if (dropDuplicatePapers) {
    // Remove duplicate papers based on their link
    const uniquePapersMap: { [link: string]: PreprintPaper } = {};
    for (const paper of allPapers) {
      uniquePapersMap[paper.link] = paper;
    }
    allPapers = Object.values(uniquePapersMap);
  }

  console.log(`Total unique papers fetched from Arxiv: ${allPapers.length}`);
  return allPapers;
}
