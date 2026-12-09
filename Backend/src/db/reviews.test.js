import { expect, it, vi } from 'vitest';
import { reviewRepository } from './reviews.js';

const reviewer = { id: 'aeeedbbb-1234-4321-8123-123456789abc' };
const owner = { id: 'b1234567-1234-4321-8123-123456789abc' };
const id = 'c1234567-1234-4321-8123-123456789abc';
const product = {
  productName: 'Whole Grain Oats',
  servingBasis: '1/2 cup',
  grams: 40,
  nutrients: { calories: 150, protein: 5, fat: 3, carbohydrates: 27, sodium: null },
};
const row = {
  id,
  account_id: owner.id,
  gtin14: '00030000010402',
  created_at: '2026-12-05',
  product: { ...product, media: { front: { mime: 'image/jpeg' } } },
  front_image_key: 'private-front',
  status: 'pending',
  revision: 1,
};
const draft = {
  decision: 'approve',
  revision: 1,
  note: 'Checked label',
  product,
  requestKey: 'd1234567-1234-4321-8123-123456789abc',
};
function setup({ duplicate = false, submission = row } = {}) {
  let prior;
  const client = {
    async query(sql, args) {
      if (sql.includes('FOR UPDATE')) return { rows: submission ? [submission] : [] };
      if (sql.startsWith('SELECT request_digest')) return { rows: prior ? [prior] : [] };
      if (sql.startsWith('INSERT INTO food_barcodes')) return { rows: duplicate ? [] : [{}] };
      if (sql.startsWith('UPDATE submissions'))
        return { rows: [{ ...row, status: args[1], revision: row.revision + 1 }] };
      if (sql.startsWith('INSERT INTO write_requests')) {
        prior = { request_digest: args[3], response_body: JSON.parse(args[4]) };
      }
      return { rows: [] };
    },
    release: vi.fn(),
  };
  vi.spyOn(client, 'query');
  const database = {
    query: vi.fn(async () => ({ rows: submission ? [submission] : [] })),
    connect: vi.fn(async () => client),
  };
  const photos = { read: vi.fn(async () => Buffer.from('photo')) };
  return { repo: reviewRepository(database, photos, reviewer.id), database, client, photos };
}
it('allows only configured reviewers to view the private queue and photos', async () => {
  const { repo, database, photos } = setup();
  expect(await repo.list(owner)).toEqual({ canReview: false, submissions: [] });
  await expect(repo.get(owner, id)).rejects.toMatchObject({ status: 403 });
  await expect(repo.photo(owner, id, 'front')).rejects.toMatchObject({ status: 403 });
  await expect(repo.decide(owner, id, draft)).rejects.toMatchObject({ status: 403 });
  expect(database.query).not.toHaveBeenCalled();
  expect((await repo.list(reviewer)).submissions[0]).not.toHaveProperty('account_id');
  expect((await repo.photo(reviewer, id, 'front')).mime).toBe('image/jpeg');
  expect(photos.read).toHaveBeenCalledWith('private-front');
});
it('publishes one food, serving and barcode and replays an identical decision', async () => {
  const { repo, client } = setup();
  const response = await repo.decide(reviewer, id, draft);
  expect(response.submission).toMatchObject({ status: 'approved', revision: 2 });
  expect(await repo.decide(reviewer, id, draft)).toEqual(response);
  const sql = client.query.mock.calls.map(([value]) => value);
  expect(sql.filter((value) => value.startsWith('INSERT INTO foods'))).toHaveLength(1);
  expect(sql.filter((value) => value.startsWith('INSERT INTO food_barcodes'))).toHaveLength(1);
  expect(sql.filter((value) => value.startsWith('INSERT INTO food_servings'))).toHaveLength(1);
  expect(sql.filter((value) => value.startsWith('INSERT INTO submission_reviews'))).toHaveLength(1);
  expect(client.release).toHaveBeenCalledTimes(2);
  await expect(repo.decide(reviewer, id, { ...draft, note: 'Different' })).rejects.toMatchObject({
    status: 409,
  });
});
it('rolls back a barcode conflict and rejects a stale revision without publishing', async () => {
  const { repo, client } = setup({ duplicate: true });
  await expect(repo.decide(reviewer, id, { ...draft, revision: 2 })).rejects.toMatchObject({
    status: 409,
  });
  await expect(repo.decide(reviewer, id, draft)).rejects.toMatchObject({ status: 409 });
  const sql = client.query.mock.calls.map(([value]) => value);
  expect(sql.filter((value) => value === 'ROLLBACK')).toHaveLength(2);
  expect(sql.some((value) => value.startsWith('UPDATE submissions'))).toBe(false);
  expect(sql).not.toContain('COMMIT');
});
it.each([
  ['needs-review', 'needs-review'],
  ['reject', 'rejected'],
])('records a %s decision with feedback and no catalog write', async (decision, status) => {
  const { repo, client } = setup();
  const response = await repo.decide(reviewer, id, { ...draft, decision, product: null });
  expect(response.submission).toMatchObject({ status, reviewNote: 'Checked label' });
  expect(client.query.mock.calls.some(([sql]) => sql.startsWith('INSERT INTO foods'))).toBe(false);
});
it('requires reviewer-checked required label values before opening a transaction', async () => {
  const { repo, database } = setup();
  await expect(
    repo.decide(reviewer, id, { ...draft, product: { ...product, grams: -1 } }),
  ).rejects.toMatchObject({
    status: 400,
  });
  expect(database.connect).not.toHaveBeenCalled();
});
