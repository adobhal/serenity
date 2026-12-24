import { expect, test } from '@playwright/test';

test('staff API health is reachable behind the staff app proxy', async ({ request }) => {
  const res = await request.get('http://127.0.0.1:5173/api/v1/health/live');
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(body.status).toBe('ok');
});