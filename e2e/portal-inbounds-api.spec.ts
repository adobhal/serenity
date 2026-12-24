import { expect, test } from '@playwright/test';

const API_BASE = 'http://127.0.0.1:3001/api/v1';
const PASSWORD = process.env.SEED_SAMPLE_PASSWORD ?? 'DemoPass#2026';

test.describe('portal inbound API contract', () => {
  test('list responses omit billing charges for tenant', async ({ request }) => {
    const login = await request.post(`${API_BASE}/auth/login`, {
      headers: { 'X-App-Surface': 'portal', 'Content-Type': 'application/json' },
      data: { email: 'portal.apex@example.com', password: PASSWORD, app_surface: 'portal' },
    });
    expect(login.ok()).toBeTruthy();
    const setCookie = login.headers()['set-cookie'] ?? '';
    const sid = setCookie.match(/whrep_portal_sid=([^;]+)/)?.[1] ?? setCookie.match(/whrep_sid=([^;]+)/)?.[1];
    expect(sid).toBeTruthy();

    const list = await request.get(`${API_BASE}/portal/inbounds?page=1&page_size=20`, {
      headers: {
        'X-App-Surface': 'portal',
        Cookie: `whrep_portal_sid=${sid}`,
      },
    });
    expect(list.ok()).toBeTruthy();
    const body = (await list.json()) as { items: Record<string, unknown>[] };
    for (const item of body.items) {
      expect(item).not.toHaveProperty('charges');
    }
  });
});