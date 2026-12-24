import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Statistic } from 'antd';
import { useNavigate } from 'react-router-dom';
import { api } from '@whrep/api-client';
import { useAuth } from './auth-ui.js';

interface SummaryItem {
  key: string;
  label: string;
  value: number;
  href: string;
}

export function OperationalSummaryStrip() {
  const { me } = useAuth();
  const navigate = useNavigate();
  const { data } = useQuery({
    queryKey: ['operations-summary'],
    enabled: me?.user.user_type === 'staff',
    queryFn: () => api.get<{ items: SummaryItem[] }>('/operations/summary'),
    staleTime: 60_000,
  });

  if (!me || me.user.user_type !== 'staff' || !data?.items?.length) {
    return null;
  }

  return (
    <div className="whrep-ops-snapshot" aria-label="Operations snapshot">
      {data.items.map((item) => (
        <div
          key={item.key}
          role="button"
          tabIndex={0}
          className={`whrep-ops-stat-tile${item.value > 0 ? ' whrep-ops-stat-tile--highlight' : ''}`}
          onClick={() => navigate(item.href)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              navigate(item.href);
            }
          }}
        >
          <Statistic title={item.label} value={item.value} />
        </div>
      ))}
    </div>
  );
}