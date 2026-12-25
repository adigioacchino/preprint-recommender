import type { PreprintPaper } from "../types.js";
import { getPreprintDateRange } from "../utils/date.js";
import { fetchWithRetry } from "../utils/fetch.js";

interface BiorxivApiItem {
  title: string;
  abstract: string;
  authors: string;
  date: string;
  doi: string;
  version: string;
}

function mapBiorxivItem(item: BiorxivApiItem): PreprintPaper {
  return {
    title: item.title,
    abstract: item.abstract,
    authors: item.authors.split("; ").map((author) => author.trim()),
    published: new Date(item.date),
    link: `https://www.biorxiv.org/content/${item.doi}v${item.version}`,
  };
}

/**
 * Fetches recent papers from a single bioRxiv category.
 * @param category - The bioRxiv category to fetch papers from (e.g., "bioinformatics").
 * @param lookBackDays - Number of days to look back for recent papers (default: 1).
 * @param offsetDays - Number of days to offset the look back period (default: 7).
 * @param verbose - Whether to log messages during fetching (default: false).
 * @returns Array of preprint papers from the specified category.
 */
export async function fetchRecentPapersBiorxivCategory(
  category: string,
  lookBackDays: number = 1,
  offsetDays: number = 7,
  verbose: boolean = false
): Promise<PreprintPaper[]> {
  if (verbose) {
    console.log(
      `Fetching papers uploaded to bioRxiv in the last ${lookBackDays} days ` +
        `with an offset of ${offsetDays} days for category: ${category}...`
    );
  }

  // Format category: replace spaces and minus with underscores
  category = category.replace(/[\s-]/g, "_");

  // Get date range as strings in yyyy-mm-dd format
  const [startDay, endDay] = getPreprintDateRange(lookBackDays, offsetDays);
  // I cannot use toISOString() because this converts to UTC, which may change
  // the date. In this way, I ensure the local date is preserved.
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

  if (verbose) {
    console.log(
      `Filtering papers published between ${startDayStr} and ${endDayStr}.`
    );
  }

  // bioRxiv API URL
  const baseBiorxivUrl = `https://api.biorxiv.org/details/biorxiv/${startDayStr}/${endDayStr}`;
  const categoryParam = `?category=${category}`;

  // Fetch and process the data (retries transient errors, throws on failure)
  const response = await fetchWithRetry(baseBiorxivUrl + categoryParam, {
    verbose,
  });
  const data = await response.json();

  const message = Array.isArray(data?.messages) ? data.messages[0] : undefined;
  if (!message) {
    throw new Error(
      `Unexpected bioRxiv API response for category ${category}: missing messages metadata`
    );
  }

  if (
    message.status === "no posts found" ||
    Number(message.total ?? 0) === 0
  ) {
    if (verbose) {
      console.log(`Fetched 0 papers from bioRxiv for category: ${category}`);
    }
    return [];
  }

  const totalResults = Number(message.total);
  if (Number.isNaN(totalResults) || !Array.isArray(data.collection)) {
    throw new Error(
      `Unexpected bioRxiv API response for category ${category}: invalid total or collection`
    );
  }

  let fetchedPapers: PreprintPaper[] = data.collection.map(mapBiorxivItem);

  // Deal with pagination if needed: bioRxiv returns max 100 results per page
  while (fetchedPapers.length < totalResults) {
    const pagedUrl = `${baseBiorxivUrl}/${fetchedPapers.length}${categoryParam}`;
    const pagedResponse = await fetchWithRetry(pagedUrl, { verbose });
    const pagedData = await pagedResponse.json();
    if (!Array.isArray(pagedData?.collection)) {
      throw new Error(
        `Unexpected bioRxiv paginated response for category ${category}: missing collection array`
      );
    }
    if (pagedData.collection.length === 0) {
      break; // Guard against infinite loop if server returns fewer items than reported total
    }
    const pagedPapers: PreprintPaper[] =
      pagedData.collection.map(mapBiorxivItem);
    fetchedPapers = fetchedPapers.concat(pagedPapers);
  }
  if (verbose) {
    console.log(
      `Fetched ${fetchedPapers.length} papers from bioRxiv for category: ${category}`
    );
  }

  return fetchedPapers;
}

/**
 * Fetches recent papers from multiple bioRxiv categories.
 * @param categories - Array of bioRxiv categories to fetch papers from.
 * @param lookBackDays - Number of days to look back for recent papers (default: 1).
 * @param offsetDays - Number of days to offset the look back period (default: 7).
 * @param dropDuplicatePapers - Whether to remove duplicate papers across categories (default: true).
 * @param verbose - Whether to log messages during fetching (default: false).
 * @returns Array of preprint papers from all specified categories.
 */
export async function fetchRecentPapersBiorxiv(
  categories: string[],
  lookBackDays: number = 1,
  offsetDays: number = 7,
  dropDuplicatePapers: boolean = true,
  verbose: boolean = false
): Promise<PreprintPaper[]> {
  let allPapers: PreprintPaper[] = [];

  for (const category of categories) {
    const papers = await fetchRecentPapersBiorxivCategory(
      category,
      lookBackDays,
      offsetDays,
      verbose
    );
    allPapers = allPapers.concat(papers);
  }

  if (dropDuplicatePapers) {
    // Remove duplicate papers based on their link
    const uniquePapersMap: { [link: string]: PreprintPaper } = {};
    for (const paper of allPapers) {
      uniquePapersMap[paper.link] = paper;
    }
    allPapers = Object.values(uniquePapersMap);
  }

  console.log(`Total unique papers fetched from bioRxiv: ${allPapers.length}`);
  return allPapers;
}
