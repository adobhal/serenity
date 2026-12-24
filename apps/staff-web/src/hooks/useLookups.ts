import { useQuery } from '@tanstack/react-query';
import { api, type ListResponse } from '@whrep/api-client';

export interface LookupOption {
  id: number;
  name: string;
  status?: string;
}

export function useWarehousesLookup(enabled = true) {
  return useQuery({
    queryKey: ['lookup', 'warehouses'],
    enabled,
    queryFn: () => api.get<ListResponse<LookupOption>>('/warehouses', { status: 'active', page_size: 200 }),
    staleTime: 60_000,
  });
}

export function useCustomersLookup(enabled = true) {
  return useQuery({
    queryKey: ['lookup', 'customers'],
    enabled,
    queryFn: () => api.get<ListResponse<LookupOption>>('/customers', { status: 'active', page_size: 200 }),
    staleTime: 60_000,
  });
}
