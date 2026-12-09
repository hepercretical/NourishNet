import { useEffect, useState } from 'react';
import { accountRequest } from '../services/accounts.js';

export function useConnectionData(path) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    accountRequest(path, { signal: request.signal })
      .then((data) => {
        if (!request.signal.aborted) setResult({ path, attempt, data });
      })
      .catch((error) => {
        if (!request.signal.aborted) setResult({ path, attempt, error });
      });
    return () => request.abort();
  }, [path, attempt]);
  return {
    ...(result?.path === path && result.attempt === attempt ? result : { loading: true }),
    reload: () => setAttempt((n) => n + 1),
  };
}
