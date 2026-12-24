import React, { useState } from 'react';
import { Select, type SelectProps } from 'antd';
import { useDebouncedValue } from '../hooks/useDebouncedValue.js';
import { useCustomersLookup } from '../hooks/useLookups.js';

type CustomerLookupSelectProps = Omit<SelectProps, 'options' | 'showSearch' | 'filterOption' | 'onSearch'>;

/** Server-backed customer typeahead (use when active tenants may exceed one list page). */
export function CustomerLookupSelect(props: CustomerLookupSelectProps) {
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const { data, isFetching } = useCustomersLookup(true, debouncedSearch);

  return (
    <Select
      showSearch
      filterOption={false}
      onSearch={setSearch}
      loading={isFetching}
      options={(data?.items ?? []).map((c) => ({ label: c.name, value: c.id }))}
      {...props}
    />
  );
}