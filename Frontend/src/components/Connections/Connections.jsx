import { useEffect, useRef, useState } from 'react';
import { accountRequest } from '../../services/accounts.js';
import { useConnectionData } from '../../hooks/useConnectionData.js';
import { usePendingAction } from '../../hooks/usePendingAction.js';
import { EmptyState, ErrorState, LoadingState } from '../DataState/DataState.jsx';
import Button from '../Button/Button.jsx';
import ConnectionComparison from '../ConnectionComparison/ConnectionComparison.jsx';

const options = { outcome: 'Daily goal outcome', distance: 'Distance from calorie target' };
const reasons = {
  harassment: 'Harassment',
  impersonation: 'Impersonation',
  'unsafe-content': 'Unsafe content',
  other: 'Other',
};
const labels = {
  accepted: 'Accepted',
  declined: 'Declined',
  removed: 'Removed',
  remove: 'Remove connection',
  block: 'Block',
  report: 'Report',
};

function ConnectionRow({ connection, mutate, pending }) {
  const { id, name, revision, status, outgoing, shared } = connection;
  const [fields, setFields] = useState(shared);
  const [action, setAction] = useState('');
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const match = { connectionId: id, revision };
  const accepted = status === 'accepted';
  const requested = status === 'pending';
  function share(values) {
    mutate(
      { ...match, action: 'share', fields: values },
      values.length ? 'Sharing choices saved.' : 'Sharing turned off.',
    );
  }
  return (
    <li className="personal-panel">
      <h3>{name}</h3>
      <p>{requested ? (outgoing ? 'Request sent' : 'Request received') : labels[status]}</p>
      {requested && !outgoing && (
        <div className="shared-form-row">
          <Button
            disabled={pending}
            onClick={() => mutate({ ...match, action: 'accept' }, 'Connection accepted.')}
          >
            Accept request
          </Button>
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() => mutate({ ...match, action: 'decline' }, 'Request declined.')}
          >
            Decline request
          </Button>
        </div>
      )}
      {accepted && (
        <>
          <a className="design-action" href={`#/app/connections/${id}`}>
            Compare progress with {name}
          </a>
          <p>
            Sharing with {name}:{' '}
            {shared.length ? shared.map((field) => options[field]).join(', ') : 'Off'}
          </p>
          <form
            className="shared-form"
            onSubmit={(event) => {
              event.preventDefault();
              share(fields);
            }}
          >
            <fieldset disabled={pending}>
              <legend>Choose what {name} can see</legend>
              {Object.entries(options).map(([field, label]) => (
                <label key={field}>
                  <input
                    type="checkbox"
                    checked={fields.includes(field)}
                    onChange={(event) =>
                      setFields(
                        event.target.checked
                          ? [...fields, field]
                          : fields.filter((item) => item !== field),
                      )
                    }
                  />
                  {label}
                </label>
              ))}
            </fieldset>
            <Button type="submit" disabled={pending}>
              Save sharing choices
            </Button>
            {shared.length > 0 && (
              <Button variant="secondary" disabled={pending} onClick={() => share([])}>
                Revoke sharing
              </Button>
            )}
          </form>
        </>
      )}
      <div className="shared-form-row">
        {(accepted || requested ? ['remove', 'block', 'report'] : ['block', 'report']).map(
          (option) => (
            <Button
              key={option}
              variant="secondary"
              disabled={pending}
              onClick={() => setAction(option)}
            >
              {option === 'remove' && requested ? 'Cancel request' : labels[option]}
            </Button>
          ),
        )}
      </div>
      {action && (
        <form
          className="shared-form personal-panel"
          onSubmit={(event) => {
            event.preventDefault();
            if (action === 'report')
              mutate(
                { action, connectionId: id, reason, details },
                'Report sent to the private review queue.',
              );
            else
              mutate(
                { ...match, action },
                action === 'block' ? 'Connection blocked.' : 'Connection removed.',
              );
          }}
        >
          <fieldset disabled={pending}>
            <legend>
              {labels[action]} · {name}
            </legend>
            {action === 'report' ? (
              <>
                <label>
                  Reason
                  <select
                    required
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                  >
                    <option value="">Choose a reason</option>
                    {Object.entries(reasons).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Details (optional)
                  <textarea
                    maxLength={2000}
                    value={details}
                    onChange={(event) => setDetails(event.target.value)}
                  />
                </label>
              </>
            ) : (
              <p>This ends the connection and removes shared progress access.</p>
            )}
          </fieldset>
          <Button type="submit" disabled={pending}>
            {action === 'report'
              ? 'Send report'
              : action === 'block'
                ? 'Confirm block'
                : 'Confirm removal'}
          </Button>
          <Button variant="secondary" disabled={pending} onClick={() => setAction('')}>
            Cancel
          </Button>
        </form>
      )}
    </li>
  );
}

export default function Connections({ date }) {
  const state = useConnectionData('/connections');
  const [code, setCode] = useState('');
  const [invite, setInvite] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  const { run, pending } = usePendingAction();
  const current = useRef(null);
  const attempt = useRef(null);
  useEffect(() => () => current.current?.abort(), []);

  function mutate(body, success) {
    return run(async () => {
      setError('');
      setMessage('');
      const signature = JSON.stringify(body);
      if (attempt.current?.signature !== signature)
        attempt.current = { signature, key: crypto.randomUUID() };
      const controller = new AbortController();
      current.current = controller;
      try {
        const data = await accountRequest('/connections', {
          body: { ...body, requestKey: attempt.current.key },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        attempt.current = null;
        setMessage(success);
        if (body.action === 'invite') setInvite(data);
        else {
          if (body.action === 'request') setCode('');
          state.reload();
        }
      } catch (failure) {
        if (controller.signal.aborted) return;
        if (failure.status === 409) {
          attempt.current = null;
          state.reload();
          setError(
            'The request or connection has changed. Review the current state before retrying.',
          );
        } else
          setError(
            failure.status === 404
              ? 'This invitation or connection is unavailable.'
              : 'The change could not be saved. Try again.',
          );
      }
    });
  }
  const rows = state.data?.connections ?? [];
  const accepted = rows.filter((row) => row.status === 'accepted');
  const selection = accepted.find((row) => row.id === selected);
  return (
    <>
      <h1>Connections</h1>
      <a href="#/app/stats">View your own goal history</a>
      {state.loading ? (
        <LoadingState message="Loading connections…" />
      ) : state.error ? (
        <ErrorState message="Connections could not be loaded." onRetry={state.reload} />
      ) : (
        <>
          <section className="personal-panel">
            <h2>Connect privately</h2>
            <p>
              Send a code to someone you know. You can accept their request before choosing anything
              to share.
            </p>
            <Button
              disabled={pending}
              onClick={() => mutate({ action: 'invite' }, 'Private invitation created.')}
            >
              Create private invitation
            </Button>
            {invite && (
              <>
                <label className="shared-field">
                  Your invitation code
                  <input readOnly value={invite.code} className="shared-field__control" />
                </label>
                <p>One use. Expires {new Date(invite.expiresAt).toLocaleString()}.</p>
              </>
            )}
            <form
              className="shared-form"
              onSubmit={(event) => {
                event.preventDefault();
                mutate({ action: 'request', code: code.trim() }, 'Connection request sent.');
              }}
            >
              <label>
                Invitation code from a friend
                <input
                  required
                  value={code}
                  maxLength={36}
                  onChange={(event) => setCode(event.target.value)}
                />
              </label>
              <Button type="submit" disabled={pending}>
                Send connection request
              </Button>
            </form>
          </section>
          {accepted.length > 0 && (
            <section className="personal-panel">
              <h2>Compare shared progress</h2>
              <label className="shared-field">
                Select a connection
                <select
                  value={selection?.id ?? ''}
                  onChange={(event) => setSelected(event.target.value)}
                >
                  <option value="">Choose a connection</option>
                  {accepted.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              {selection && (
                <ConnectionComparison key={selected} id={selected} date={date} compact />
              )}
            </section>
          )}
          <h2>Requests and connections</h2>
          {rows.length ? (
            <ul className="shared-form">
              {rows.map((connection) => (
                <ConnectionRow
                  key={`${connection.id}:${connection.revision}`}
                  connection={connection}
                  mutate={mutate}
                  pending={pending}
                />
              ))}
            </ul>
          ) : (
            <EmptyState title="No connections yet">
              Create or use a private invitation to get started.
            </EmptyState>
          )}
          {state.data?.canModerate && (
            <a href="#/app/connections/reports">Open private report queue</a>
          )}
        </>
      )}
      {pending && <p role="status">Saving connection change…</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
