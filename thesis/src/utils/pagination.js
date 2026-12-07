// Shared helpers for the backend's StandardResultsSetPagination (core/pagination.py):
//   default 10 rows per page, ?page=N, ?page_size=N (max 50),
//   response shape { count, next, previous, results }.

export const DEFAULT_PAGE_SIZE = 10;
export const MAX_PAGE_SIZE = 50;
export const PAGE_SIZE_OPTIONS = [10, 25, 50];

// Set to true once the backend accepts search / filter / ordering query parameters on the list endpoints
// (each page documents the parameter names it sends). While this is false, the search box and filters
// only narrow the rows already loaded for the CURRENT page, and changing them does not call the server.
export const SERVER_FILTERS = false;

// Accepts a plain array (old shape) or a paginated object and always returns the same structure.
export const parsePage = (data) => {
  if (Array.isArray(data)) {
    return { results: data, count: data.length, next: null, previous: null };
  }
  const results = Array.isArray(data?.results) ? data.results : [];
  const count = Number.isFinite(Number(data?.count)) ? Number(data.count) : results.length;
  return { results, count, next: data?.next || null, previous: data?.previous || null };
};

// Appends query parameters, skipping empty values.
export const buildUrl = (base, params = {}) => {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    search.set(key, String(value));
  });
  const query = search.toString();
  if (!query) return base;
  return `${base}${base.includes('?') ? '&' : '?'}${query}`;
};

const pad2 = (n) => String(n).padStart(2, '0');
export const toYMD = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

// Turns the date filter UI state into created_from / created_to (YYYY-MM-DD) query parameters.
export const getDateRangeParams = (preset, from, to) => {
  if (from || to) return { created_from: from || '', created_to: to || '' };

  const now = new Date();
  if (preset === 'today') {
    const today = toYMD(now);
    return { created_from: today, created_to: today };
  }
  if (preset === '7_days' || preset === '30_days') {
    const start = new Date(now);
    start.setDate(start.getDate() - (preset === '7_days' ? 7 : 30));
    return { created_from: toYMD(start), created_to: toYMD(now) };
  }
  return {};
};

// Loads EVERY page of a list endpoint (50 rows per request). Use it only for short, bounded lists
// (emergency units, barangay admins). Failure bodies are not read, so callers can still parse them.
//   returns { ok, status, response, results, truncated }
export async function fetchAllPages(
  baseUrl,
  options = {},
  { pageSize = MAX_PAGE_SIZE, maxPages = 20 } = {},
  fetcher = (url, opts) => fetch(url, opts)
) {
  const origin = new URL(baseUrl, window.location.origin).origin;
  let url = buildUrl(baseUrl, { page_size: pageSize });
  const results = [];
  let response = null;

  for (let i = 0; url && i < maxPages; i++) {
    response = await fetcher(url, options);

    if (!response || !response.ok) {
      return { ok: false, status: response ? response.status : 0, response, results, truncated: false };
    }

    const page = parsePage(await response.json());
    results.push(...page.results);

    if (page.next) {
      // Rebuild the "next" link on our own origin to avoid http/https host mismatches
      const next = new URL(page.next, origin);
      url = `${origin}${next.pathname}${next.search}`;
    } else {
      url = null;
    }
  }

  return { ok: true, status: 200, response, results, truncated: Boolean(url) };
}