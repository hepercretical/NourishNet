import { scaleNutrition } from '../utils/nutrition.js';
import { effectiveGoal, localToday, shiftDay } from '../../../shared/personal.js';
import manufacturer from '../../../Backend/catalog/manufacturer-foods.json';
import fairlife from '../../../Backend/catalog/fairlife-nutrition-plan-chocolate.json';
import { demoConnections, demoError, demoPersonal, demoSubmission } from './demoFeatures.js';

const storageKey = 'nourishnet:private-preview:v2';
const nutrientKeys = ['calories', 'protein', 'fat', 'carbohydrates', 'sodium'];
const meals = ['breakfast', 'lunch', 'dinner', 'snack'];
export const demoAccount = {
  id: 'local-demo',
  displayName: 'Avery · blank diary',
  timeZone: 'America/Denver',
};
export const demoAccounts = [
  demoAccount,
  { id: 'local-demo-robin', displayName: 'Robin · reviewer', timeZone: 'Asia/Tokyo' },
];
export const demoFoods = [...manufacturer.foods, ...fairlife.foods];

function makeEntry(food, { date, quantity, meal }, id = crypto.randomUUID()) {
  return {
    id,
    revision: 1,
    date,
    meal,
    quantity,
    foodName: food.name,
    servingBasis: food.servingBasis,
    nutrients: { ...food.nutrients },
    contribution: scaleNutrition(food.nutrients, quantity),
  };
}

function initialState() {
  const food = demoFoods[0];
  const today = localToday(demoAccounts[1].timeZone);
  const days = [7, 36, 37, 38, 39, 40, 41].map((offset) => shiftDay(today, -offset));
  const target = {
    id: 'preview-goal-1',
    objective: 'maintain',
    effectiveDate: days.at(-1),
    calories: 300,
    mode: 'deficit',
    macroMode: 'grams',
    macros: null,
    provenance: { kind: 'manual' },
  };
  const weights = [
    { id: 'preview-weight-1', date: days[2], kg: 70, removed: false },
    { id: 'preview-weight-2', date: days[0], kg: 70.2, removed: false },
  ];
  const appearance = { mode: 'light', accent: 'green', revision: 0 };
  return {
    actors: {
      [demoAccount.id]: { entries: [], goals: [], weights: [], appearance },
      [demoAccounts[1].id]: {
        appearance,
        weights,
        goals: [target],
        entries: [1.5, 1.4, 1, 2.2, 2.5, 3, 2].map((quantity, index) =>
          makeEntry(
            food,
            { date: days[index], quantity, meal: 'breakfast' },
            `preview-diary-${index}`,
          ),
        ),
      },
    },
    requests: {},
    submissions: [],
    published: [],
    invitations: {},
    reports: [],
  };
}

export function isLocalDemo() {
  return import.meta.env.DEV && new URLSearchParams(window.location.search).get('demo') === '1';
}

function aggregate(entries) {
  return Object.fromEntries(
    nutrientKeys.map((key) => [
      key,
      entries.some((entry) => entry.contribution[key] == null)
        ? null
        : Number(entries.reduce((total, entry) => total + entry.contribution[key], 0).toFixed(8)),
    ]),
  );
}

function fingerprint(photo) {
  if (!photo) return photo;
  let value = 2166136261;
  for (const char of photo.data) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return [photo.mime, photo.data.length, value];
}

export async function demoRequest(path, { body, signal, method, account = demoAccount } = {}) {
  signal?.throwIfAborted();
  const url = new URL(path, 'http://demo.invalid');
  const saved = localStorage.getItem(storageKey);
  const state = saved ? JSON.parse(saved) : initialState();
  const profile = state.actors[account.id];
  const foods = [...demoFoods, ...state.published];
  if (url.pathname === '/foods/barcode') {
    const input = url.searchParams.get('code')?.trim() ?? '';
    const sum = [...input]
      .reverse()
      .reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3), 0);
    if (!/^(?:\d{8}|\d{12,14})$/.test(input) || sum % 10 !== 0)
      throw demoError('Check the barcode.');
    const gtin14 = input.padStart(14, '0');
    const matches = foods.filter((food) => food.gtin14 === gtin14);
    return {
      status: matches.length ? 'found' : 'unknown',
      barcode: { input, gtin14 },
      foods: matches,
    };
  }
  if (url.pathname === '/foods') {
    const query = (url.searchParams.get('q') || '').trim().toLowerCase();
    return {
      foods: query
        ? foods.filter((food) => food.name.toLowerCase().includes(query)).slice(0, 25)
        : [],
    };
  }
  if (url.pathname === '/diary' && !body) {
    const date = url.searchParams.get('date');
    const entries = profile.entries.filter((entry) => entry.date === date);
    return {
      date,
      timeZone: account.timeZone,
      goal: effectiveGoal(profile.goals, date),
      totals: aggregate(entries),
      meals: meals.map((name) => {
        const selected = entries.filter((entry) => entry.meal === name);
        return { name, entries: selected, totals: aggregate(selected) };
      }),
    };
  }
  const signature = JSON.stringify([
    path,
    method,
    body && {
      ...body,
      ...(Object.hasOwn(body, 'front')
        ? { front: fingerprint(body.front), label: fingerprint(body.label) }
        : {}),
    },
  ]);
  const key = body?.requestKey ? `${account.id}:${body.requestKey}` : undefined;
  const prior = key && state.requests[key];
  if (prior) {
    if (prior.signature !== signature)
      throw demoError('Use a new request for changed choices.', 409);
    if (prior.result.submission) {
      const original = prior.result.submission;
      return {
        submission: {
          ...original,
          photos: state.submissions.find((item) => item.id === original.id)?.photos,
        },
      };
    }
    return prior.result;
  }
  const [, feature, id] = url.pathname.split('/');
  const workflow = {
    url,
    id,
    account,
    body,
    profile,
    state,
    aggregate,
    foods,
    reviewer: account.id === demoAccounts[1].id,
  };
  let result;
  let entry;
  if (feature === 'personal') result = demoPersonal(id, workflow);
  else if (feature === 'reviews' || feature === 'submissions')
    result = demoSubmission({ ...workflow, path: feature });
  else if (feature === 'connections')
    result = demoConnections({ ...workflow, actors: demoAccounts });
  else if (url.pathname === '/diary' && body) {
    const food = foods.find((item) => item.servingId === body.servingId);
    if (!food || !meals.includes(body.meal)) throw demoError('Choose a food and meal.');
    entry = makeEntry(food, body);
    profile.entries.push(entry);
  } else if (url.pathname.startsWith('/diary/entries/')) {
    const entryId = url.pathname.split('/').at(-1);
    entry = profile.entries.find((item) => item.id === entryId && item.date === body.date);
    if (!entry || entry.revision !== body.revision)
      throw demoError('Reload this diary before making another change.', 409);
    if (method === 'DELETE')
      profile.entries = profile.entries.filter((item) => item.id !== entry.id);
    else if (method === 'PATCH' && meals.includes(body.meal)) {
      entry.contribution = scaleNutrition(entry.nutrients, body.quantity);
      Object.assign(entry, {
        quantity: body.quantity,
        meal: body.meal,
        revision: entry.revision + 1,
      });
    } else throw demoError('Choose a supported diary action.');
  } else throw demoError('This feature is unavailable in the preview.');
  result ??= { date: body.date, entry };
  signal?.throwIfAborted();
  if (body) {
    if (key)
      state.requests[key] = {
        signature,
        result: result.submission
          ? { submission: { ...result.submission, photos: undefined } }
          : structuredClone(result),
      };
    localStorage.setItem(storageKey, JSON.stringify(state));
  }
  return result;
}
