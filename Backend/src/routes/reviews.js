export function reviewRoute(path) {
  if (path === '/api/reviews') return { kind: 'review', methods: ['GET'] };
  const match = path.match(/^\/api\/reviews\/([0-9a-f-]+)(?:\/photos\/(front|label))?$/i);
  return match
    ? {
        kind: 'review',
        id: match[1],
        photo: match[2],
        methods: match[2] ? ['GET'] : ['GET', 'POST'],
      }
    : null;
}
