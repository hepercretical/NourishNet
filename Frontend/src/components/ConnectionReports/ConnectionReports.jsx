import { EmptyState, ErrorState, LoadingState } from '../DataState/DataState.jsx';
import { useConnectionData } from '../../hooks/useConnectionData.js';

export default function ConnectionReports() {
  const state = useConnectionData('/connections/reports');
  return (
    <>
      <h1>Private connection reports</h1>
      <a href="#/app/connections">Back to Connections</a>
      {state.loading ? (
        <LoadingState message="Loading reports…" />
      ) : state.error?.status === 404 ? (
        <EmptyState title="Report queue unavailable">
          This queue is available to permitted moderators.
        </EmptyState>
      ) : state.error ? (
        <ErrorState message="Reports could not be loaded." onRetry={state.reload} />
      ) : state.data.reports.length ? (
        <ul>
          {state.data.reports.map((report) => (
            <li key={report.id} className="personal-panel">
              <h2>{report.reason.replaceAll('-', ' ')}</h2>
              <p>
                From {report.reporter} about {report.reported}
              </p>
              <p>
                <time dateTime={report.createdAt}>
                  {new Date(report.createdAt).toLocaleString()}
                </time>
              </p>
              {report.details && <p>{report.details}</p>}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="No connection reports">
          New reports appear here when they are submitted.
        </EmptyState>
      )}
    </>
  );
}
