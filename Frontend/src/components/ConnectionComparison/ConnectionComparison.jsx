import { useState } from 'react';
import { EmptyState, ErrorState, LoadingState } from '../DataState/DataState.jsx';
import { useConnectionData } from '../../hooks/useConnectionData.js';

const labels = {
  unlogged: 'No food logged',
  incomplete: 'Incomplete nutrition data',
  'no-goal': 'No goal set',
  'not-shared': 'Not shared',
  future: 'Future day',
  met: 'Goal met',
  outside: 'Outside goal',
  shared: 'Shared distance',
};
function describe(day) {
  const label = labels[day?.state] ?? 'Unavailable';
  if (day?.distance === undefined) return label;
  return `${label} · ${day.distance.toLocaleString(undefined, { maximumFractionDigits: 2 })} kcal from target`;
}

export default function ConnectionComparison({ id, date, compact = false }) {
  const [selected, select] = useState(date);
  const month = selected.slice(0, 7);
  const last = new Date(`${month}-01T12:00:00Z`);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  const from = compact ? date : `${month}-01`;
  const to = compact ? date : `${month}-${last.getUTCDate()}`;
  const state = useConnectionData(
    `/connections/${id}/progress?${new URLSearchParams({ from, to })}`,
  );
  const byDate = (person, day) => person.days.find((entry) => entry.date === day);
  const data = state.data;
  return (
    <>
      {compact ? <h3>Selected day progress</h3> : <h1>Goal progress comparison</h1>}
      {!compact && (
        <>
          <a href="#/app/connections">Back to Connections</a>
          <div className="shared-form personal-panel">
            <label>
              Comparison month
              <input
                type="month"
                value={month}
                min="0001-01"
                max="9999-12"
                onChange={(event) => {
                  const value = event.target.value;
                  if (/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value)) select(`${value}-01`);
                }}
              />
            </label>
            <label>
              Compare date
              <select value={selected} onChange={(event) => select(event.target.value)}>
                {Array.from({ length: last.getUTCDate() }, (_, index) => {
                  const option = `${month}-${String(index + 1).padStart(2, '0')}`;
                  return (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  );
                })}
              </select>
            </label>
          </div>
        </>
      )}
      {state.loading ? (
        <LoadingState message="Loading shared progress…" />
      ) : state.error?.status === 404 ? (
        <EmptyState title="Comparison unavailable">
          Open Connections to choose an available connection.
        </EmptyState>
      ) : state.error ? (
        <ErrorState message="Progress could not be loaded." onRetry={state.reload} />
      ) : (
        <>
          <p>
            Each person is compared with their own goal for that local date, based on logged foods.
          </p>
          <div aria-live="polite">
            {Object.entries({ you: data.you, friend: data.friend }).map(([key, person]) => {
              const day = byDate(person, selected);
              return (
                <section
                  key={key}
                  className="personal-panel"
                  aria-label={key === 'you' ? 'Your progress' : 'Connection progress'}
                >
                  {compact ? <h4>{person.name}</h4> : <h2>{person.name}</h2>}
                  <p>
                    {selected} · {day?.timeZone ?? person.timeZone}
                  </p>
                  <p>{describe(day)}</p>
                </section>
              );
            })}
          </div>
          {!compact && (
            <details>
              <summary>List all dates in this month</summary>
              <ul>
                {data.you.days.map((day) => {
                  const friend = byDate(data.friend, day.date);
                  return (
                    <li key={day.date}>
                      <button type="button" onClick={() => select(day.date)}>
                        {day.date}
                      </button>
                      <p>
                        You ({day.timeZone}): {describe(day)}
                      </p>
                      <p>
                        {data.friend.name} ({friend?.timeZone ?? data.friend.timeZone}):{' '}
                        {describe(friend)}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </>
      )}
    </>
  );
}
