// Name search against Open Food Facts' Search-a-licious service.
//
// Search results carry no per-100g nutrition, so this only returns products to
// choose from. Choosing one goes through GET /api/foods/barcode/:barcode, which
// fetches the nutrition, saves the food once and returns it.
//
// Open Food Facts asks clients to keep search traffic low (about 10 requests a
// minute), so results are cached and outgoing searches are rate-limited for the
// whole server, not per user.

const SEARCH_URL = "https://search.openfoodfacts.org/search";
const USER_AGENT = "GetFitGetRich/1.0 (CS353 student project)";
// Only products whose nutrition table has been filled in can be logged.
const COMPLETE = 'states_tags:"en:nutrition-facts-completed"';
const BARCODE = /^(?:[0-9]{8}|[0-9]{12,14})$/;

export const SEARCH_TIMEOUT_MS = 5000;
export const PAGE_SIZE = 20;
export const MIN_QUERY = 2;
export const MAX_QUERY = 100;
export const CACHE_TTL_MS = 10 * 60 * 1000;
export const CACHE_MAX = 200;
export const RATE_WINDOW_MS = 60 * 1000;
export const RATE_MAX = 8;

const cache = new Map();
let recentSearches = [];

export function resetSearchState() {
    cache.clear();
    recentSearches = [];
}

export class SearchError extends Error {
    constructor(status, message, retryAfter) {
        super(message);
        this.status = status;
        this.retryAfter = retryAfter;
    }
}

// Keep letters, digits and simple punctuation. Everything else becomes a space,
// so user input can't inject search-query syntax such as field filters or quotes.
export function normaliseQuery(value) {
    if (typeof value !== "string") return null;
    const query = value.normalize("NFKC").replace(/[^\p{L}\p{N}'\-]+/gu, " ")
        // A leading "-" means "exclude" in the search syntax; keep hyphens only inside words.
        .replace(/(^|\s)['\-]+/g, "$1").replace(/\s+/g, " ").trim().toLowerCase();
    return query.length >= MIN_QUERY && query.length <= MAX_QUERY ? query : null;
}

// Brands arrive as taxonomy entries ("xx:Coles"), slugs ("bagrry-s") or plain text.
function brandName(brands) {
    const first = Array.isArray(brands) ? brands[0] : typeof brands === "string" ? brands.split(",")[0] : null;
    if (typeof first !== "string") return null;
    const brand = first.replace(/^[a-z]{2}:/, "").trim();
    return brand && brand.length <= 100 ? brand : null;
}

function text(value, max) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed && trimmed.length <= max && !trimmed.includes("\0") ? trimmed : null;
}

export function mapHits(data) {
    if (!data || typeof data !== "object" || !Array.isArray(data.hits)) return null;
    const seen = new Set();
    const results = [];
    for (const hit of data.hits) {
        if (!hit || typeof hit !== "object") continue;
        const barcode = hit.code;
        const name = text(hit.product_name, 200);
        if (typeof barcode !== "string" || !BARCODE.test(barcode) || !name || seen.has(barcode)) continue;
        seen.add(barcode);
        results.push({ barcode, name, brand: brandName(hit.brands), quantity: text(hit.quantity, 50) });
    }
    return results;
}

function takeRateSlot(now) {
    recentSearches = recentSearches.filter((at) => now - at < RATE_WINDOW_MS);
    if (recentSearches.length >= RATE_MAX) {
        return Math.max(1, Math.ceil((recentSearches[0] + RATE_WINDOW_MS - now) / 1000));
    }
    recentSearches.push(now);
    return 0;
}

async function fetchSearch(query) {
    const url = new URL(SEARCH_URL);
    url.searchParams.set("q", `${query} ${COMPLETE}`);
    url.searchParams.set("page_size", String(PAGE_SIZE));
    url.searchParams.set("fields", "code,product_name,brands,quantity");

    const controller = new AbortController();
    let timer;
    const deadline = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
            reject(new SearchError(504, "Online food search timed out. Please try again."));
            controller.abort();
        }, SEARCH_TIMEOUT_MS);
    });
    try {
        // One deadline covers both the response headers and reading the body.
        return await Promise.race([
            (async () => {
                const response = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: controller.signal });
                if (response.status === 429) throw new SearchError(429, "Online food search is busy. Please try again in a minute.", 60);
                if (!response.ok) throw new SearchError(502, "Online food search is unavailable. Please try again later.");
                const results = mapHits(await response.json().catch(() => null));
                if (!results) throw new SearchError(502, "Online food search returned an invalid response.");
                return results;
            })(),
            deadline,
        ]);
    } catch (error) {
        if (error instanceof SearchError) throw error;
        throw new SearchError(502, "Online food search is unavailable. Please try again later.");
    } finally {
        clearTimeout(timer);
    }
}

export async function searchFoods(query, now = Date.now()) {
    const cached = cache.get(query);
    if (cached && now - cached.at < CACHE_TTL_MS) return cached.results;
    cache.delete(query);

    const retryAfter = takeRateSlot(now);
    if (retryAfter) throw new SearchError(429, "Online food search is busy. Please try again in a minute.", retryAfter);

    const results = await fetchSearch(query);
    cache.set(query, { at: now, results });
    // Maps keep insertion order, so the first key is the oldest entry.
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return results;
}
