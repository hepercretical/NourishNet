import { createHash, randomUUID } from 'node:crypto';
import { AccountError } from '../auth/service.js';
import { uuidPattern } from './submissionValidation.js';
import { localDate } from './validation.js';
import { goalOutcome, localToday } from '../../../shared/personal.js';

const fields = ['outcome', 'distance'];
const reasons = ['harassment', 'impersonation', 'unsafe-content', 'other'];
const actions = {
  invite: [],
  request: ['code'],
  accept: ['connectionId', 'revision'],
  decline: ['connectionId', 'revision'],
  share: ['connectionId', 'revision', 'fields'],
  remove: ['connectionId', 'revision'],
  block: ['connectionId', 'revision'],
  report: ['connectionId', 'reason', 'details'],
};
const digest = (value) => createHash('sha256').update(value).digest('hex');
const fail = (message = 'Check the connection details.', status = 400) => {
  throw new AccountError(message, status);
};
const unavailable = () => fail('This connection is unavailable.', 404);
const validId = (id) => typeof id === 'string' && uuidPattern.test(id);

function draftOf(body) {
  if (!body || typeof body.action !== 'string' || !Object.hasOwn(actions, body.action)) fail();
  const { action, requestKey, connectionId, revision, code, reason, details } = body;
  if (
    Object.keys(body).sort().join() !==
      ['action', 'requestKey', ...actions[action]].sort().join() ||
    !validId(requestKey) ||
    (action === 'request' && !validId(code)) ||
    (actions[action].includes('connectionId') && !validId(connectionId)) ||
    (actions[action].includes('revision') && (!Number.isSafeInteger(revision) || revision < 1))
  )
    fail();
  if (
    action === 'share' &&
    (!Array.isArray(body.fields) ||
      body.fields.length > fields.length ||
      new Set(body.fields).size !== body.fields.length ||
      !body.fields.every((field) => fields.includes(field)))
  )
    fail('Choose which progress details to share.');
  if (
    action === 'report' &&
    (!reasons.includes(reason) || typeof details !== 'string' || details.length > 2000)
  )
    fail('Choose a report reason and enter up to 2,000 characters.');
  return {
    action,
    key: requestKey.toLowerCase(),
    connectionId: connectionId?.toLowerCase(),
    revision,
    code: code?.toLowerCase(),
    fields: body.fields?.slice().sort(),
    reason,
    details: details?.trim(),
  };
}

const pairBlock = `SELECT 1 FROM account_blocks
  WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)`;
async function blocked(client, a, b) {
  return (await client.query(pairBlock, [a, b])).rows.length !== 0;
}
function pairLock(client, a, b) {
  return client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,1))', [
    [a, b].sort().join(':'),
  ]);
}

async function invite(client, actor) {
  const code = randomUUID();
  await client.query(
    'UPDATE connection_invitations SET used_at=now() WHERE account_id=$1 AND used_at IS NULL',
    [actor],
  );
  const { rows } = await client.query(
    "INSERT INTO connection_invitations (code_digest,account_id,expires_at) VALUES ($1,$2,now() + interval '1 day') RETURNING expires_at",
    [digest(code), actor],
  );
  return { code, expiresAt: new Date(rows[0].expires_at).toISOString() };
}

async function redeem(client, actor, code) {
  const key = digest(code);
  const { rows } = await client.query(
    'SELECT account_id FROM connection_invitations WHERE code_digest=$1 AND used_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE',
    [key],
  );
  const owner = rows[0]?.account_id;
  if (!owner || actor === owner) fail('This invitation is unavailable.', 404);
  const [low, high] = [actor, owner].sort();
  await pairLock(client, low, high);
  if (await blocked(client, low, high)) fail('This invitation is unavailable.', 404);
  const request = await client.query(
    `INSERT INTO connections (id,account_low,account_high,requested_by) VALUES($1,$2,$3,$4)
     ON CONFLICT(account_low,account_high) DO UPDATE SET
       status='pending',requested_by=EXCLUDED.requested_by,revision=connections.revision+1
       WHERE connections.status IN ('declined','removed')
     RETURNING id`,
    [randomUUID(), low, high, actor],
  );
  if (!request.rows.length) fail('A request or connection already exists.', 409);
  await client.query('UPDATE connection_invitations SET used_at=now() WHERE code_digest=$1', [key]);
  return { saved: true };
}

const participant = `id=$1 AND (account_low=$2 OR account_high=$2)`;
async function connectionAction(client, actor, draft) {
  const { action, connectionId, revision } = draft;
  const args = [connectionId, actor];
  const found = await client.query(`SELECT * FROM connections WHERE ${participant}`, args);
  const pair = found.rows[0];
  if (!pair) unavailable();
  const friend = actor === pair.account_low ? pair.account_high : pair.account_low;
  await pairLock(client, actor, friend);
  const { rows } = await client.query(
    `SELECT * FROM connections WHERE ${participant} FOR UPDATE`,
    args,
  );
  const connection = rows[0];
  if (!connection) unavailable();
  if (action !== 'report' && (await blocked(client, actor, friend))) unavailable();
  if (action !== 'report' && connection.revision !== revision)
    fail('This connection has changed. Reload before trying again.', 409);

  if (action === 'report') {
    await client.query(
      'INSERT INTO abuse_reports (id,reporter_id,reported_id,reason,details) VALUES ($1,$2,$3,$4,$5)',
      [randomUUID(), actor, friend, draft.reason, draft.details],
    );
    return { saved: true };
  }
  if (action === 'share') {
    if (connection.status !== 'accepted') unavailable();
    await client.query(
      "DELETE FROM connection_sharing WHERE connection_id=$1 AND shared_by=$2 AND progress_field IN ('outcome','distance')",
      args,
    );
    for (const field of draft.fields) {
      await client.query(
        'INSERT INTO connection_sharing (connection_id,account_low,account_high,shared_by,progress_field) VALUES ($1,$2,$3,$4,$5)',
        [connectionId, pair.account_low, pair.account_high, actor, field],
      );
    }
    await client.query('UPDATE connections SET revision=revision+1 WHERE id=$1', [connectionId]);
    return { saved: true };
  }
  if (action === 'accept' || action === 'decline') {
    if (connection.status !== 'pending' || connection.requested_by === actor) unavailable();
    await client.query('UPDATE connections SET status=$2,revision=revision+1 WHERE id=$1', [
      connectionId,
      action === 'accept' ? 'accepted' : 'declined',
    ]);
    return { saved: true };
  }
  if (action === 'remove' && !['pending', 'accepted'].includes(connection.status)) unavailable();
  if (action === 'block') {
    await client.query(
      'INSERT INTO account_blocks (blocker_id,blocked_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
      [actor, friend],
    );
  }
  await client.query('DELETE FROM connection_sharing WHERE connection_id=$1', [connectionId]);
  await client.query("UPDATE connections SET status='removed',revision=revision+1 WHERE id=$1", [
    connectionId,
  ]);
  return { saved: true };
}

async function progressRows(client, account, from, to) {
  const { rows } = await client.query(
    `SELECT calendar.day::date::text AS day, diary.time_zone, totals.count, totals.calories,
            goal.mode, goal.calories AS target
       FROM generate_series($2::date::timestamp,$3::date::timestamp,interval '1 day') AS calendar(day)
       LEFT JOIN diary_days diary ON diary.account_id=$1 AND diary.local_date=calendar.day::date
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS count, sum(quantity*calories_kcal)::text AS calories
           FROM diary_entries WHERE day_id=diary.id
       ) totals ON true
       LEFT JOIN LATERAL (
         SELECT mode,calories::text FROM personal_goal_versions
          WHERE account_id=$1 AND effective_date<=calendar.day::date
          ORDER BY effective_date DESC,created_at DESC,id DESC LIMIT 1
       ) goal ON true ORDER BY calendar.day`,
    [account.id, from, to],
  );
  return rows;
}

function comparisonDay(row, account, today, shared) {
  const { day, time_zone } = row;
  const output = { date: day, timeZone: time_zone ?? account.timeZone };
  if (day > today) return { ...output, state: 'future' };
  const outcome = goalOutcome(
    row.calories,
    row.count,
    row.target ? { calories: row.target, mode: row.mode } : null,
  );
  if (outcome.state === 'unknown') return { ...output, state: 'incomplete' };
  if (outcome.distance === undefined) return { ...output, state: outcome.state };
  return {
    ...output,
    state: shared.includes('outcome') ? outcome.state : 'shared',
    ...(shared.includes('distance') ? { distance: outcome.distance } : {}),
  };
}

export function connectionRepository(database, moderatedIds = '') {
  const moderators = new Set(
    moderatedIds
      .split(',')
      .map((id) => id.trim().toLowerCase())
      .filter(validId),
  );
  const canModerate = (account) => account.testStaff === true || moderators.has(account.id);
  return {
    async list(account) {
      const { rows } = await database.query(
        `SELECT c.id,c.status,c.revision,c.requested_by=$1 AS outgoing,a.display_name,
                ARRAY(SELECT progress_field FROM connection_sharing s WHERE s.connection_id=c.id AND s.shared_by=$1
                      AND s.progress_field IN ('outcome','distance') ORDER BY progress_field) AS shared
         FROM connections c JOIN accounts a ON a.id=CASE WHEN c.account_low=$1 THEN c.account_high ELSE c.account_low END
         WHERE (c.account_low=$1 OR c.account_high=$1)
           AND NOT EXISTS (SELECT 1 FROM account_blocks b WHERE
             (b.blocker_id=$1 AND b.blocked_id=a.id) OR (b.blocker_id=a.id AND b.blocked_id=$1))
         ORDER BY (c.status='accepted' OR c.status='pending') DESC,c.created_at DESC,c.id LIMIT 50`,
        [account.id],
      );
      return {
        canModerate: canModerate(account),
        connections: rows.map((row) => ({
          id: row.id,
          status: row.status,
          revision: row.revision,
          outgoing: row.outgoing,
          name: row.display_name,
          shared: row.shared,
        })),
      };
    },
    async mutate(account, body) {
      const draft = draftOf(body);
      const signature = digest(JSON.stringify(draft));
      const client = await database.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [account.id]);
        const { rows } = await client.query(
          "SELECT request_digest,response_body FROM write_requests WHERE account_id=$1 AND operation='connections' AND request_key=$2",
          [account.id, draft.key],
        );
        const prior = rows[0];
        if (prior && prior.request_digest !== signature)
          fail('Use a new key for a different change.', 409);
        const result = prior
          ? prior.response_body
          : draft.action === 'invite'
            ? await invite(client, account.id)
            : draft.action === 'request'
              ? await redeem(client, account.id, draft.code)
              : await connectionAction(client, account.id, draft);
        if (!prior) {
          await client.query(
            "INSERT INTO write_requests (account_id,operation,request_key,request_digest,response_status,response_body) VALUES ($1,'connections',$2,$3,200,$4::jsonb)",
            [account.id, draft.key, signature, JSON.stringify(result)],
          );
        }
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    async progress(account, id, from, to) {
      if (!validId(id)) unavailable();
      try {
        localDate(from);
        localDate(to);
      } catch {
        fail('Choose valid local dates.');
      }
      if (from > to || Date.parse(to) - Date.parse(from) > 30 * 86400000)
        fail('Choose up to 31 local dates.');
      const client = await database.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const { rows } = await client.query(
          `SELECT a.id,a.display_name,a.time_zone
           FROM connections c JOIN accounts a ON a.id=CASE WHEN c.account_low=$2 THEN c.account_high ELSE c.account_low END
           WHERE c.id=$1 AND (c.account_low=$2 OR c.account_high=$2) AND c.status='accepted'`,
          [id, account.id],
        );
        const friend = rows[0];
        if (!friend || (await blocked(client, account.id, friend.id))) unavailable();
        const selected = await client.query(
          "SELECT progress_field FROM connection_sharing WHERE connection_id=$1 AND shared_by=$2 AND progress_field IN ('outcome','distance')",
          [id, friend.id],
        );
        const shared = selected.rows.map((row) => row.progress_field);
        const ownerDays = await progressRows(client, account, from, to);
        const friendAccount = { id: friend.id, timeZone: friend.time_zone };
        const now = new Date();
        const friendDays = shared.length
          ? (await progressRows(client, friendAccount, from, to)).map((row) =>
              comparisonDay(row, friendAccount, localToday(friend.time_zone, now), shared),
            )
          : ownerDays.map(({ day }) => ({
              date: day,
              timeZone: friend.time_zone,
              state: 'not-shared',
            }));
        const result = {
          from,
          to,
          you: {
            name: 'You',
            timeZone: account.timeZone,
            days: ownerDays.map((row) =>
              comparisonDay(row, account, localToday(account.timeZone, now), fields),
            ),
          },
          friend: { name: friend.display_name, timeZone: friend.time_zone, days: friendDays },
        };
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    async reports(account) {
      if (!canModerate(account)) unavailable();
      const { rows } = await database.query(
        `SELECT r.id,r.reason,r.details,r.created_at, source.display_name AS reporter,
                target.display_name AS reported
         FROM abuse_reports r JOIN accounts source ON source.id=r.reporter_id
         JOIN accounts target ON target.id=r.reported_id ORDER BY r.created_at DESC,r.id LIMIT 50`,
      );
      return {
        reports: rows.map(({ id, reason, details, created_at, reporter, reported }) => ({
          id,
          reason,
          details,
          createdAt: new Date(created_at).toISOString(),
          reporter,
          reported,
        })),
      };
    },
  };
}
