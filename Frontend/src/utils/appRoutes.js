const simple = new Set([
  'app',
  'app/dashboard',
  'app/summary',
  'app/stats',
  'app/track',
  'app/connections',
  'app/connections/reports',
  'app/settings/goals',
  'app/settings/profile',
  'app/settings/notifications',
  'app/settings/password',
  'app/settings/appearance',
  'app/search',
  'app/scan',
  'app/submissions',
  'app/submissions/new',
  'app/reviews',
  'app/settings',
  'app/login',
  'app/signup',
  'app/verify',
  'app/recover',
  'app/reset',
  'app/profile',
]);
export function isAppRoute(route) {
  if (typeof route !== 'string' || !route.startsWith('/')) return false;
  const path = route.slice(1);
  if (simple.has(path)) return true;
  if (/^app\/(?:search|scan)\/(?:Breakfast|Lunch|Dinner|Snack)$/.test(path)) return true;
  return /^app\/(?:submissions|reviews|connections)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    path,
  );
}
