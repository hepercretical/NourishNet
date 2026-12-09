import { useEffect, useState } from 'react';
import { usesNeonAuth } from '../../services/hostedConfig.js';
import { loadPrivatePhoto } from '../../services/privatePhotos.js';
import Button from '../Button/Button.jsx';

export default function PrivatePhoto({ src, alt, className }) {
  const [state, setState] = useState({}),
    [attempt, setAttempt] = useState(0);
  const direct = !usesNeonAuth || (import.meta.env.DEV && src.startsWith('data:image/'));
  useEffect(() => {
    if (direct) return;
    const controller = new AbortController();
    let objectUrl;
    loadPrivatePhoto(src, { signal: controller.signal })
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setState({ src, url: objectUrl, attempt });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ src, error: true, attempt });
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src, attempt, direct]);
  const current = state.src === src && state.attempt === attempt;
  if (current && state.error)
    return (
      <div>
        <p role="alert">{alt} could not be loaded.</p>
        <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
          Retry {alt.toLowerCase()}
        </Button>
      </div>
    );
  if (!direct && !current) return <p role="status">Loading {alt.toLowerCase()}…</p>;
  return (
    <img
      key={attempt}
      src={direct ? src : state.url}
      alt={alt}
      className={className}
      onError={() => setState({ src, attempt, error: true })}
    />
  );
}
