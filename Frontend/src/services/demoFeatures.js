import {
  effectiveGoal,
  goalOutcome,
  localToday,
  shiftDay,
  streaks,
} from '../../../shared/personal.js';

export function demoError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

const reviewStatus = { approve: 'approved', reject: 'rejected', 'needs-review': 'needs-review' };
const photoUrl = (photo) => `data:${photo.mime};base64,${photo.data}`;
const dateOrder = (a, b) => a.date.localeCompare(b.date);
export function demoPersonal(action, { url, body, account, profile, state, aggregate }) {
  const { goals, weights, entries } = profile;
  const date = url.searchParams.get('date');
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (action === 'goals') {
    if (!body) return { goal: effectiveGoal(goals, date) };
    const prior = goals.findLast((goal) => goal.effectiveDate === body.effectiveDate);
    if ((prior?.id ?? null) !== body.currentVersion) throw demoError('This goal changed.', 409);
    const goal = { ...body, id: crypto.randomUUID() };
    goals.push(goal);
    goals.sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
    return { goal };
  }
  if (action === 'stats') {
    const dates = [...new Set(entries.map((item) => item.date))].sort();
    const days = dates.map((when) => {
      const selected = entries.filter((item) => item.date === when);
      return { date: when, count: selected.length, calories: aggregate(selected).calories };
    });
    return {
      days: days.filter((day) => day.date >= from && day.date <= to),
      goals,
      streaks: streaks(days, goals, localToday(account.timeZone)),
    };
  }
  if (action === 'weights') {
    if (!body) {
      const rows = weights.filter((row) => !row.removed).sort(dateOrder);
      return {
        earliest: rows[0]?.date ?? null,
        weights: rows.filter((row) => row.date >= from && row.date <= to),
      };
    }
    const prior = weights.find((row) => row.date === body.date && !row.removed);
    if ((prior?.id ?? null) !== body.currentVersion) throw demoError('This weight changed.', 409);
    const weight = {
      id: crypto.randomUUID(),
      date: body.date,
      kg: body.weight * (body.unit === 'lb' ? 0.45359237 : 1),
      removed: body.removed,
    };
    if (prior) Object.assign(prior, weight);
    else weights.push(weight);
    return { weight };
  }
  if (action === 'appearance') {
    if (!body) return profile.appearance;
    if (profile.appearance.revision !== body.revision) throw demoError('Appearance changed.', 409);
    profile.appearance = { mode: body.mode, accent: body.accent, revision: body.revision + 1 };
    return profile.appearance;
  }
  if (action === 'profile') {
    if (body) profile.name = body.displayName;
    return { saved: Boolean(body) };
  }
  if (action === 'notifications')
    return {
      submissions: state.submissions.filter((item) => item.owner === account.id).map(publicRecord),
    };
  throw demoError('Try this account action in the authenticated app.');
}

function publicRecord({ owner: _owner, ...record }) {
  return record;
}

export function demoSubmission({ path, id, body, account, state, foods, reviewer }) {
  const review = path === 'reviews';
  if (!id && !body)
    return {
      ...(review ? { canReview: reviewer } : {}),
      submissions: state.submissions
        .filter((item) =>
          review
            ? reviewer && item.owner !== account.id && item.status === 'pending'
            : item.owner === account.id,
        )
        .map(publicRecord),
    };
  const existing = state.submissions.find((item) => item.id === id);
  if (
    id &&
    (!existing ||
      (review ? !reviewer || existing.owner === account.id : existing.owner !== account.id))
  )
    throw demoError('Submission unavailable.', 404);
  if (!body) return { submission: publicRecord(existing) };
  if (existing && body.revision !== existing.revision)
    throw demoError('This submission changed.', 409);
  if (review) {
    if (existing.status !== 'pending') throw demoError('This submission changed.', 409);
    if (body.decision === 'approve') {
      if (foods.some((food) => food.gtin14 === existing.barcode))
        throw demoError('Barcode already published.', 409);
      state.published.push({
        id: crypto.randomUUID(),
        servingId: crypto.randomUUID(),
        gtin14: existing.barcode,
        name: body.product.productName,
        servingBasis: body.product.servingBasis,
        grams: body.product.grams,
        nutrients: body.product.nutrients,
      });
    }
    Object.assign(existing, {
      status: reviewStatus[body.decision],
      reviewNote: body.note,
      revision: existing.revision + 1,
    });
    return { submission: publicRecord(existing) };
  }
  const barcode = body.barcode.padStart(14, '0');
  if (
    foods.some((food) => food.gtin14 === barcode) ||
    (!existing &&
      state.submissions.some(
        (item) =>
          item.owner === account.id &&
          item.barcode === barcode &&
          ['pending', 'needs-review'].includes(item.status),
      ))
  )
    throw demoError('Barcode already recorded.', 409);
  if (existing && existing.status !== 'needs-review')
    throw demoError('This submission changed.', 409);
  const submission = {
    id: existing?.id ?? crypto.randomUUID(),
    owner: account.id,
    barcode,
    productName: body.productName,
    servingBasis: body.servingBasis,
    nutrients: body.nutrients,
    photos: {
      front: body.front ? photoUrl(body.front) : existing?.photos.front,
      label: body.label ? photoUrl(body.label) : existing?.photos.label,
    },
    status: 'pending',
    reviewNote: existing?.reviewNote ?? '',
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    revision: (existing?.revision ?? 0) + 1,
  };
  if (existing) Object.assign(existing, submission);
  else state.submissions.push(submission);
  return { submission: publicRecord(submission) };
}

function dayProgress(when, actor, profile, fields, aggregate) {
  const date = { date: when, timeZone: actor.timeZone };
  if (!fields.length) return { ...date, state: 'not-shared' };
  if (when > localToday(actor.timeZone)) return { ...date, state: 'future' };
  const entries = profile.entries.filter((entry) => entry.date === when);
  const result = goalOutcome(
    aggregate(entries).calories,
    entries.length,
    effectiveGoal(profile.goals, when),
  );
  return {
    ...date,
    state:
      result.state === 'unknown'
        ? 'incomplete'
        : !fields.includes('outcome') && result.distance !== undefined
          ? 'shared'
          : result.state,
    ...(fields.includes('distance') && result.distance !== undefined
      ? { distance: result.distance }
      : {}),
  };
}

export function demoConnections({ url, id, body, account, state, actors, aggregate, reviewer }) {
  const own = account.id;
  const friend = actors.find((actor) => actor.id !== own);
  const other = friend.id;
  const relationship = state.connection;
  if (id === 'reports') {
    if (!reviewer) throw demoError('Queue unavailable.', 404);
    return { reports: state.reports };
  }
  if (id) {
    if (relationship?.status !== 'accepted' || id !== relationship.id || relationship.blocked)
      throw demoError('Comparison unavailable.', 404);
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const daysFor = (actor, shared) => {
      const days = [];
      for (let when = from; when <= to && days.length < 31; when = shiftDay(when, 1))
        days.push(dayProgress(when, actor, state.actors[actor.id], shared, aggregate));
      return { name: actor.id === own ? 'You' : actor.displayName, timeZone: actor.timeZone, days };
    };
    return {
      from,
      to,
      you: daysFor(account, ['outcome', 'distance']),
      friend: daysFor(friend, relationship.shared[other] ?? []),
    };
  }
  if (!body) {
    return {
      canModerate: reviewer,
      connections:
        !relationship || relationship.blocked
          ? []
          : [
              {
                id: relationship.id,
                name: friend.displayName,
                status: relationship.status,
                revision: relationship.revision,
                outgoing: relationship.requester === own,
                shared: relationship.shared[own] ?? [],
              },
            ],
    };
  }
  if (body.action === 'invite') {
    const code = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 86400000).toISOString();
    state.invitations[own] = { code, expiresAt };
    return { code, expiresAt };
  }
  if (body.action === 'request') {
    const invite = state.invitations[other];
    if (
      invite?.code !== body.code ||
      invite.expiresAt <= new Date().toISOString() ||
      relationship?.blocked
    )
      throw demoError('Invitation unavailable.', 404);
    if (['accepted', 'pending'].includes(relationship?.status))
      throw demoError('Connection exists.', 409);
    state.connection = {
      id: crypto.randomUUID(),
      requester: own,
      status: 'pending',
      revision: 1,
      shared: {},
    };
    delete state.invitations[other];
    return { saved: true };
  }
  if (body.connectionId !== relationship?.id) throw demoError('Connection unavailable.', 404);
  if (body.action === 'report') {
    state.reports.push({
      id: crypto.randomUUID(),
      reporter: account.displayName,
      reported: friend.displayName,
      reason: body.reason,
      details: body.details,
      createdAt: new Date().toISOString(),
    });
    return { saved: true };
  }
  if (body.revision !== relationship.revision) throw demoError('Connection changed.', 409);
  if (body.action === 'accept' || body.action === 'decline') {
    if (relationship.status !== 'pending' || relationship.requester === own)
      throw demoError('Request unavailable.', 404);
    relationship.status = body.action === 'accept' ? 'accepted' : 'declined';
  } else if (body.action === 'share' && relationship.status === 'accepted') {
    relationship.shared[own] = body.fields;
  } else if (body.action === 'remove' || body.action === 'block') {
    relationship.status = 'removed';
    relationship.shared = {};
    relationship.blocked = body.action === 'block';
  } else throw demoError('Connection action unavailable.', 404);
  relationship.revision++;
  return { saved: true };
}
