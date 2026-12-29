// Customer list pagination recovery (Tier 1 item 5).
//
// GET /api/v1/customers returns one bounded page (max 250 rows) plus the
// full matching total in the X-Total-Count header. Callers that ask for
// the customer list without an explicit limit want every customer — the
// directory and its client-side search, the project customer pickers — so
// they page through offsets until the total is collected instead of
// silently showing only the first page.

export const CUSTOMER_LIST_PAGE_SIZE = 250;

export interface CustomerListPageResult<T> {
  items: T[];
  /** Full matching row count from X-Total-Count, or null if absent. */
  total: number | null;
}

export function parseCustomerListTotal(headerValue: string | null): number | null {
  if (headerValue === null || headerValue.trim() === "") return null;
  const parsed = Number(headerValue);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Collect every page from `fetchPage(offset, limit)` until the reported
 * total is reached. Without a total (older backend), a short page marks
 * the end. Fails loudly rather than returning a silently truncated list
 * when a page comes back empty before the total is collected.
 */
export async function collectAllCustomerPages<T>(
  fetchPage: (offset: number, limit: number) => Promise<CustomerListPageResult<T>>,
  pageSize: number = CUSTOMER_LIST_PAGE_SIZE
): Promise<T[]> {
  const collected: T[] = [];
  let offset = 0;
  for (;;) {
    const page = await fetchPage(offset, pageSize);
    collected.push(...page.items);
    if (page.total !== null && collected.length >= page.total) return collected;
    if (page.items.length < pageSize) {
      if (page.total !== null && collected.length < page.total) {
        throw new Error(
          `Customer list incomplete: received ${collected.length} of ${page.total} customers`
        );
      }
      return collected;
    }
    offset += page.items.length;
  }
}
