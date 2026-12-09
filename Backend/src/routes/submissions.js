import { AccountError } from '../auth/service.js';
import { submissionBodyLimit } from '../db/submissionValidation.js';
import { reviewRoute } from './reviews.js';
import { localSessionToken, readJson } from './request.js';

const readSubmission = (request) =>
  readJson(request, submissionBodyLimit, 'These photos are too large.');
export function submissionRoutes({ getServices, origin }) {
  return async (request, response, url) => {
    const collection = url.pathname === '/api/submissions';
    const match = url.pathname.match(
      /^\/api\/submissions\/([0-9a-f-]+)(?:\/photos\/(front|label))?$/i,
    );
    const review = reviewRoute(url.pathname);
    if (!collection && !match && !review) return false;
    try {
      const methods =
        review?.methods ?? (collection ? ['GET', 'POST'] : match[2] ? ['GET'] : ['GET', 'PATCH']);
      if (!methods.includes(request.method)) {
        response.setHeader('Allow', methods.join(', '));
        throw new AccountError('Method not allowed.', 405);
      }
      if (url.search) throw new AccountError('Submission routes do not accept query parameters.');
      if (request.method !== 'GET' && request.headers.origin !== origin)
        throw new AccountError('Use the local app.', 403);
      const services = getServices();
      const account = await services.auth.session(localSessionToken(request));
      const photoKind = review?.photo ?? match?.[2];
      if (photoKind) {
        const repository = review ? services.reviews : services.submissions;
        const photo = await repository.photo(account, review?.id ?? match[1], photoKind);
        response.setHeader('Content-Type', photo.mime);
        response.setHeader('X-Content-Type-Options', 'nosniff');
        response.writeHead(200);
        response.end(photo.bytes);
        return true;
      }
      if (review) {
        const { reviews } = services;
        const payload = !review.id
          ? await reviews.list(account)
          : request.method === 'GET'
            ? await reviews.get(account, review.id)
            : await reviews.decide(account, review.id, await readJson(request));
        response.writeHead(200);
        response.end(JSON.stringify(payload));
        return true;
      }
      const body = collection
        ? request.method === 'GET'
          ? await services.submissions.list(account)
          : await services.submissions.create(account, await readSubmission(request))
        : request.method === 'GET'
          ? await services.submissions.get(account, match[1])
          : await services.submissions.correct(account, match[1], await readSubmission(request));
      response.writeHead(request.method === 'POST' ? 201 : 200);
      response.end(JSON.stringify(body));
    } catch (error) {
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      response.writeHead(error instanceof AccountError ? error.status : 503);
      response.end(
        JSON.stringify({
          error:
            error instanceof AccountError
              ? error.message
              : 'The submission service is unavailable. Your choices are kept; try again.',
        }),
      );
    }
    return true;
  };
}
