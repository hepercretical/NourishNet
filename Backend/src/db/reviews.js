import { createHash, randomUUID } from 'node:crypto';
import { AccountError } from '../auth/service.js';
import { publicSubmission } from './submissions.js';
import { uuidPattern } from './submissionValidation.js';
import { nutritionAmount } from './validation.js';

const nutrients = ['calories', 'protein', 'fat', 'carbohydrates', 'sodium'];
const statuses = { 'needs-review': 'needs-review', reject: 'rejected', approve: 'approved' };
const result = (row) => publicSubmission(row, '/api/reviews');

function exact(body, keys) {
  return (
    body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    Object.keys(body).sort().join(',') === keys
  );
}

function reviewDraft(body) {
  if (
    !exact(body, 'decision,note,product,requestKey,revision') ||
    typeof body.decision !== 'string' ||
    !Object.hasOwn(statuses, body.decision) ||
    typeof body.note !== 'string' ||
    body.note.length > 2000 ||
    (body.decision !== 'approve' && !body.note.trim()) ||
    !Number.isSafeInteger(body.revision) ||
    body.revision < 1 ||
    typeof body.requestKey !== 'string' ||
    !uuidPattern.test(body.requestKey)
  ) {
    throw new AccountError('Check the review decision, feedback and revision.');
  }
  let product = null;
  if (body.decision === 'approve') {
    const candidate = body.product;
    if (
      !exact(candidate, 'grams,nutrients,productName,servingBasis') ||
      typeof candidate.productName !== 'string' ||
      !candidate.productName.trim() ||
      candidate.productName.trim().length > 200 ||
      typeof candidate.servingBasis !== 'string' ||
      !candidate.servingBasis.trim() ||
      candidate.servingBasis.trim().length > 100 ||
      !exact(candidate.nutrients, 'calories,carbohydrates,fat,protein,sodium')
    ) {
      throw new AccountError('Enter the product name, serving and reviewed label values.');
    }
    try {
      nutritionAmount(candidate.grams, { positive: true, nullable: true });
      for (const name of nutrients) {
        nutritionAmount(candidate.nutrients[name], { nullable: name === 'sodium' });
      }
    } catch {
      throw new AccountError(
        'Enter supported amounts from the label and leave unknown sodium blank.',
      );
    }
    product = {
      productName: candidate.productName.trim(),
      servingBasis: candidate.servingBasis.trim(),
      grams: candidate.grams,
      nutrients: Object.fromEntries(nutrients.map((name) => [name, candidate.nutrients[name]])),
    };
  } else if (body.product !== null) {
    throw new AccountError('Include catalog values only with an approval.');
  }
  const { decision, revision } = body;
  const note = body.note.trim();
  const digest = createHash('sha256').update(JSON.stringify([decision, revision, note, product]));
  return {
    decision,
    revision,
    note,
    product,
    digest: digest.digest('hex'),
    key: body.requestKey.toLowerCase(),
  };
}

async function publish(client, barcode, product) {
  const food = randomUUID();
  await client.query(
    "INSERT INTO foods (id,name,provenance,catalog_active,source_checked_on) VALUES ($1,$2,'reviewed-submission',true,CURRENT_DATE)",
    [food, product.productName],
  );
  const barcodeResult = await client.query(
    'INSERT INTO food_barcodes (gtin14,food_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING food_id',
    [barcode, food],
  );
  if (!barcodeResult.rows.length)
    throw new AccountError('This barcode already belongs to a catalog product.', 409);
  await client.query(
    `INSERT INTO food_servings
       (id,food_id,label,grams,calories_kcal,protein_g,fat_g,carbohydrates_g,sodium_mg)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [randomUUID(), food, product.servingBasis, product.grams, ...Object.values(product.nutrients)],
  );
  return food;
}

export function reviewRepository(database, photos, allowedIds = '') {
  const allowed = new Set(
    allowedIds
      .split(',')
      .map((id) => id.trim().toLowerCase())
      .filter((id) => uuidPattern.test(id)),
  );
  const canReview = (account) =>
    account.testStaff === true || allowed.has(account.id.toLowerCase());
  function assertReviewer(account, id) {
    if (!canReview(account)) throw new AccountError('Review access is required.', 403);
    if (!uuidPattern.test(id)) throw new AccountError('Review item not found.', 404);
  }
  async function find(account, id) {
    assertReviewer(account, id);
    const row = (
      await database.query('SELECT * FROM submissions WHERE id=$1 AND account_id<>$2', [
        id,
        account.id,
      ])
    ).rows[0];
    if (!row) throw new AccountError('Review item not found.', 404);
    return row;
  }
  return {
    async list(account) {
      if (!canReview(account)) return { canReview: false, submissions: [] };
      const queue = await database.query(
        "SELECT * FROM submissions WHERE status='pending' AND account_id<>$1 ORDER BY created_at,id LIMIT 50",
        [account.id],
      );
      return { canReview: true, submissions: queue.rows.map(result) };
    },
    async get(account, id) {
      return { submission: result(await find(account, id)) };
    },
    async photo(account, id, kind) {
      if (kind !== 'front' && kind !== 'label') throw new AccountError('Photo not found.', 404);
      const row = await find(account, id);
      return {
        bytes: await photos.read(row[`${kind}_image_key`]),
        mime: row.product.media[kind].mime,
      };
    },
    async decide(account, id, body) {
      assertReviewer(account, id);
      const draft = reviewDraft(body);
      const client = await database.connect();
      const operation = `submission.review:${id.toLowerCase()}`;
      try {
        await client.query('BEGIN');
        const row = (
          await client.query(
            'SELECT * FROM submissions WHERE id=$1 AND account_id<>$2 FOR UPDATE',
            [id, account.id],
          )
        ).rows[0];
        if (!row) throw new AccountError('Review item not found.', 404);
        const prior = (
          await client.query(
            'SELECT request_digest,response_body FROM write_requests WHERE account_id=$1 AND operation=$2 AND request_key=$3',
            [account.id, operation, draft.key],
          )
        ).rows[0];
        if (prior) {
          if (prior.request_digest !== draft.digest)
            throw new AccountError('This request key belongs to another review.', 409);
          await client.query('COMMIT');
          return prior.response_body;
        }
        if (row.status !== 'pending' || row.revision !== draft.revision)
          throw new AccountError('This submission has changed. Reload the review.', 409);
        const food = draft.product ? await publish(client, row.gtin14, draft.product) : null;
        await client.query(
          'INSERT INTO submission_reviews (id,submission_id,reviewer_account_id,decision,note,reviewed_at) VALUES ($1,$2,$3,$4,$5,clock_timestamp())',
          [randomUUID(), id, account.id, draft.decision, draft.note],
        );
        const saved = (
          await client.query(
            'UPDATE submissions SET status=$2,published_food_id=$3,revision=revision+1 WHERE id=$1 RETURNING *',
            [id, statuses[draft.decision], food],
          )
        ).rows[0];
        const response = { submission: result({ ...saved, review_note: draft.note }) };
        await client.query(
          'INSERT INTO write_requests (account_id,operation,request_key,request_digest,response_status,response_body) VALUES ($1,$2,$3,$4,200,$5::jsonb)',
          [account.id, operation, draft.key, draft.digest, JSON.stringify(response)],
        );
        await client.query('COMMIT');
        return response;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
