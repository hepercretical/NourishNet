import { AccountError } from '../auth/service.js';

export function localSessionToken(request) {
  return (request.headers.cookie || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('nourishnet_session='))
    ?.slice('nourishnet_session='.length);
}

export async function readJson(request, limit = 8192, tooLarge = 'This request is too large.') {
  if (!request.headers['content-type']?.startsWith('application/json'))
    throw new AccountError('Send JSON.', 415);
  let size = 0;
  const parts = [];
  for await (const part of request) {
    size += part.length;
    if (size > limit) throw new AccountError(tooLarge, 413);
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new AccountError('Check the JSON body.');
  }
}
