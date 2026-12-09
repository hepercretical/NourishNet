import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { demoAccounts, demoFoods, demoRequest, isLocalDemo } from './localDemo.js';

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllEnvs();
  window.history.replaceState({}, '', '/');
});
const draft = {
  date: '2026-11-09',
  quantity: 1.5,
  meal: 'lunch',
  servingId: demoFoods[0].servingId,
  requestKey: 'one',
};
it('requires explicit development opt-in and is disabled in production', () => {
  window.history.replaceState({}, '', '/?demo=1');
  expect(isLocalDemo()).toBe(true);
  vi.stubEnv('DEV', false);
  expect(isLocalDemo()).toBe(false);
});
it('searches actual foods case-insensitively, replays saves once and preserves empty days', async () => {
  expect((await demoRequest('/foods?q=QUAKER')).foods).toHaveLength(1);
  expect((await demoRequest('/foods?q=no-match')).foods).toEqual([]);
  await demoRequest('/diary', { body: draft });
  await demoRequest('/diary', { body: draft });
  const diary = await demoRequest('/diary?date=2026-11-09');
  expect(diary.meals[1].entries).toHaveLength(1);
  expect(diary.totals).toMatchObject({ calories: 225, sodium: 0 });
  expect((await demoRequest('/diary?date=2026-11-08')).totals.calories).toBe(0);
  await expect(demoRequest('/diary', { body: { ...draft, quantity: 2 } })).rejects.toThrow();
});

it('publishes a reviewed barcode for the second preview actor and scopes sharing per actor', async () => {
  const [owner, reviewer] = demoAccounts;
  const body = {
    barcode: '030000010402',
    productName: 'Quaker Old Fashioned Oats (42 oz canister)',
    servingBasis: '1/2 cup dry (40 g)',
    nutrients: demoFoods[0].nutrients,
    front: { mime: 'image/jpeg', data: 'test-photo' },
    label: { mime: 'image/jpeg', data: 'test-photo' },
    requestKey: 'submission',
  };
  const barcodePath = `/foods/barcode?code=${body.barcode}`;
  expect((await demoRequest(barcodePath)).status).toBe('unknown');
  const { submission } = await demoRequest('/submissions', { account: owner, body });
  expect((await demoRequest('/reviews', { account: owner })).canReview).toBe(false);
  expect((await demoRequest('/reviews', { account: reviewer })).submissions).toHaveLength(1);
  await demoRequest(`/reviews/${submission.id}`, {
    account: reviewer,
    body: {
      decision: 'approve',
      revision: 1,
      note: '',
      product: { ...body, grams: 40 },
      requestKey: 'review',
    },
  });
  const { foods } = await demoRequest(barcodePath, { account: reviewer });
  await demoRequest('/diary', {
    account: reviewer,
    body: { ...draft, servingId: foods[0].servingId },
  });
  expect((await demoRequest('/diary?date=2026-11-09', { account: owner })).totals.calories).toBe(0);

  const { code } = await demoRequest('/connections', {
    account: owner,
    body: { action: 'invite' },
  });
  await demoRequest('/connections', { account: reviewer, body: { action: 'request', code } });
  const {
    connections: [friend],
  } = await demoRequest('/connections', { account: owner });
  await demoRequest('/connections', {
    account: owner,
    body: { action: 'accept', connectionId: friend.id, revision: 1 },
  });
  const path = `/connections/${friend.id}/progress?from=2026-11-09&to=2026-11-09`;
  expect((await demoRequest(path, { account: owner })).friend.days[0].state).toBe('not-shared');
  await demoRequest('/connections', {
    account: reviewer,
    body: { action: 'share', connectionId: friend.id, revision: 2, fields: ['outcome'] },
  });
  expect((await demoRequest(path, { account: owner })).friend.days[0].state).not.toBe('not-shared');
  await demoRequest('/connections', {
    account: reviewer,
    body: { action: 'share', connectionId: friend.id, revision: 3, fields: [] },
  });
  expect((await demoRequest(path, { account: owner })).friend.days[0].state).toBe('not-shared');
});
it('rejects stale edits and cancelled saves without changing data', async () => {
  const saved = await demoRequest('/diary', { body: draft });
  await expect(
    demoRequest(`/diary/entries/${saved.entry.id}`, {
      method: 'PATCH',
      body: { ...draft, revision: 99, requestKey: 'edit' },
    }),
  ).rejects.toMatchObject({ status: 409 });
  const controller = new AbortController();
  controller.abort();
  await expect(
    demoRequest('/diary', { body: { ...draft, requestKey: 'cancel' }, signal: controller.signal }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect((await demoRequest('/diary?date=2026-11-09')).meals[1].entries).toHaveLength(1);
});
