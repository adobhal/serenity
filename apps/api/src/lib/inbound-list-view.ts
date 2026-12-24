/**
 * Pure inbound list "view" resolution — kept in sync with staff inbounds list + ops snapshot counts.
 */
export type InboundListView = 'today' | 'Open' | 'Closed' | 'Canceled' | 'all';

export function normalizeInboundListView(raw: string | undefined): InboundListView {
  const view = raw ?? 'today';
  if (view === 'today' || view === 'Open' || view === 'Closed' || view === 'Canceled' || view === 'all') {
    return view;
  }
  return 'all';
}

/** When true, list API restricts to today's date and Open status (matches ops "open inbounds today"). */
export function inboundViewUsesTodayOpenFilter(view: InboundListView): boolean {
  return view === 'today';
}