import { useRef, useState, useEffect, useLayoutEffect } from 'react';
import { installPreviewTransport } from '../../services/previewTransport.js';
import AccountTracker from '../AccountTracker/AccountTracker.jsx';
import TrackerNavigation from '../TrackerNavigation/TrackerNavigation.jsx';
import { demoAccount, demoAccounts, demoRequest } from '../../services/localDemo.js';
import Button from '../Button/Button.jsx';
import { useAppRoute } from '../../hooks/useAppRoute.js';
import { isAppRoute } from '../../utils/appRoutes.js';
import '../LiveApp/LiveApp.css';

export default function LocalDemo({ route: suppliedRoute }) {
  const currentRoute = useAppRoute();
  const route = suppliedRoute ?? (isAppRoute(currentRoute) ? currentRoute : '/app/dashboard');
  const [account, setAccount] = useState(() => {
    try {
      return (
        demoAccounts.find(
          (actor) => actor.id === sessionStorage.getItem('nourishnet:preview-actor'),
        ) ?? demoAccount
      );
    } catch {
      return demoAccount;
    }
  });
  const scenario = useRef('');
  const [armed, setArmed] = useState('');
  useLayoutEffect(
    () =>
      installPreviewTransport(async (path, options) => {
        const next = scenario.current;
        const apply = next !== 'incomplete' || path.startsWith('/personal/stats?');
        if (apply) {
          scenario.current = '';
          if (next) setArmed('');
        }
        if (next === 'slow') await new Promise((resolve) => setTimeout(resolve, 1500));
        if (next === 'fail') throw new Error('Preview request failure.');
        const result = await demoRequest(path, { ...options, account });
        if (apply && next === 'incomplete' && result.days?.length) result.days[0].calories = null;
        return result;
      }),
    [account],
  );
  const [notice, setNotice] = useState('');
  const main = useRef(null);
  useEffect(() => {
    main.current?.focus();
  }, [route]);
  return (
    <div className="live-app">
      <a
        className="live-app__skip"
        href="#live-content"
        onClick={(event) => {
          event.preventDefault();
          main.current?.focus();
        }}
      >
        Skip to main content
      </a>
      <TrackerNavigation route={route} />
      <p className="live-app__notice">
        Local preview · Source-backed foods and fictional accounts. Changes stay in this browser. No
        login or API required.
      </p>
      <main ref={main} id="live-content" tabIndex={-1}>
        <details className="personal-panel">
          <summary>Development preview controls</summary>
          <div className="shared-form">
            <label>
              Preview account
              <select
                value={account.id}
                onChange={(event) => {
                  const selected = demoAccounts.find((actor) => actor.id === event.target.value);
                  if (!selected) return;
                  setAccount(selected);
                  setNotice('');
                  try {
                    sessionStorage.setItem('nourishnet:preview-actor', selected.id);
                  } catch {
                    // The current actor still works when browser storage is unavailable.
                  }
                }}
              >
                {demoAccounts.map((actor) => (
                  <option key={actor.id} value={actor.id}>
                    {actor.displayName}
                  </option>
                ))}
              </select>
            </label>
            <Button
              variant="secondary"
              onClick={() => {
                scenario.current = 'fail';
                setArmed('The next preview request will fail.');
              }}
            >
              Fail next request
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                scenario.current = 'slow';
                setArmed('The next preview request will be slow.');
              }}
            >
              Slow next request
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                scenario.current = 'incomplete';
                setArmed('Change calendar months to preview a logged day with missing calories.');
              }}
            >
              Preview incomplete calendar data
            </Button>
            {armed && <p role="status">{armed}</p>}
            <p>For UPC 030000010402, use these manufacturer photos.</p>
            <a href="/preview-assets/quaker-front.jpg" download>
              Download package front
            </a>
            <a href="/preview-assets/quaker-label.jpg" download>
              Download nutrition label
            </a>
          </div>
        </details>
        {notice && <p role="status">{notice}</p>}
        <AccountTracker key={account.id} account={account} route={route} onNotice={setNotice} />
      </main>
    </div>
  );
}
