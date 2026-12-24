import { useQuery } from '@tanstack/react-query';
import { api, type ListResponse } from '@whrep/api-client';

export interface LookupOption {
  id: number;
  name: string;
  status?: string;
}

const LOOKUP_PAGE_SIZE = 200;
/** Safety cap: 50 pages × 200 = 10k active lookup rows. */
const LOOKUP_MAX_PAGES = 50;

async function fetchAllLookupPages(
  path: '/warehouses' | '/customers',
  baseParams: Record<string, string | number | boolean | undefined>,
): Promise<LookupOption[]> {
  const items: LookupOption[] = [];
  for (let page = 1; page <= LOOKUP_MAX_PAGES; page += 1) {
    const res = await api.get<ListResponse<LookupOption>>(path, {
      ...baseParams,
      page,
      page_size: LOOKUP_PAGE_SIZE,
    });
    for (const row of res.items) {
      items.push({ id: row.id, name: row.name, status: row.status });
    }
    if (page >= res.pagination.total_pages) break;
  }
  return items;
}

export function useWarehousesLookup(enabled = true) {
  return useQuery({
    queryKey: ['lookup', 'warehouses', 'all-pages'],
    enabled,
    queryFn: async () => ({
      items: await fetchAllLookupPages('/warehouses', { status: 'active' }),
    }),
    staleTime: 60_000,
  });
}

/**
 * When `search` is empty, loads all active customers (paginated server fetch).
 * With a search term, uses server-side `q` (typeahead) for large directories.
 */
export function useCustomersLookup(enabled = true, search = '') {
  const q = search.trim();
  return useQuery({
    queryKey: ['lookup', 'customers', q || 'all-pages'],
    enabled,
    queryFn: async () => {
      if (!q) {
        return { items: await fetchAllLookupPages('/customers', { status: 'active' }) };
      }
      const res = await api.get<ListResponse<LookupOption>>('/customers', {
        status: 'active',
        q,
        page: 1,
        page_size: 50,
      });
      return {
        items: res.items.map((row) => ({ id: row.id, name: row.name, status: row.status })),
      };
    },
    staleTime: 60_000,
  });
}