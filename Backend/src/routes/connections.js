import { AccountError } from '../auth/service.js';
import { localSessionToken, readJson } from './request.js';

export function connectionRoute(path) {
  if (path === '/api/connections') return { kind: 'connections', methods: ['GET', 'POST'] };
  if (path === '/api/connections/reports')
    return { kind: 'connections', action: 'reports', methods: ['GET'] };
  const match = path.match(/^\/api\/connections\/([0-9a-f-]+)\/progress$/i);
  return match ? { kind: 'connections', action: 'progress', id: match[1], methods: ['GET'] } : null;
}

export async function runConnection(feature, { url, request, repository, account, bodyOf }) {
  const expected = feature.action === 'progress' ? 'from,to' : '';
  if ([...url.searchParams.keys()].sort().join() !== expected)
    throw new AccountError('Supply only the required date parameters.');
  if (feature.action === 'progress')
    return repository.progress(
      account,
      feature.id,
      url.searchParams.get('from'),
      url.searchParams.get('to'),
    );
  if (feature.action === 'reports') return repository.reports(account);
  return request.method === 'GET'
    ? repository.list(account)
    : repository.mutate(account, await bodyOf(request));
}

export function connectionRoutes({ getServices, origin }) {
  return async (request, response, url) => {
    const feature = connectionRoute(url.pathname);
    if (!feature) return false;
    try {
      if (!feature.methods.includes(request.method)) {
        response.setHeader('Allow', feature.methods.join(', '));
        throw new AccountError('Method not allowed.', 405);
      }
      if (request.method !== 'GET' && request.headers.origin !== origin)
        throw new AccountError('Use the local app for this action.', 403);
      const services = getServices();
      const account = await services.auth.session(localSessionToken(request));
      const body = await runConnection(feature, {
        url,
        request,
        repository: services.connections,
        account,
        bodyOf: readJson,
      });
      response.writeHead(200);
      response.end(JSON.stringify(body));
    } catch (error) {
      response.writeHead(error instanceof AccountError ? error.status : 503);
      response.end(
        JSON.stringify({
          error:
            error instanceof AccountError
              ? error.message
              : 'Connections could not be loaded. Try again.',
        }),
      );
    }
    return true;
  };
}
