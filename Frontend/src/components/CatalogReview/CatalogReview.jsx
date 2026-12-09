import { useEffect, useRef, useState } from 'react';
import { accountRequest } from '../../services/accounts.js';
import { usePendingAction } from '../../hooks/usePendingAction.js';
import Button from '../Button/Button.jsx';
import { EmptyState, ErrorState, LoadingState } from '../DataState/DataState.jsx';
import PrivatePhoto from '../PrivatePhoto/PrivatePhoto.jsx';
import '../Submissions/Submissions.css';

const fields = {
  calories: 'Calories (kcal)',
  protein: 'Protein (g)',
  fat: 'Fat (g)',
  carbohydrates: 'Carbohydrates (g)',
  sodium: 'Sodium (mg, optional)',
};
const amountFormat = /^\d+(?:\.\d{1,4})?$/;
const actions = {
  approve: 'Approve and publish',
  'needs-review': 'Request changes',
  reject: 'Reject submission',
};

function useReview(id) {
  const [state, setState] = useState({ loading: true });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    accountRequest(id ? `/reviews/${id}` : '/reviews', { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState({ data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setState({ error });
      });
    return () => controller.abort();
  }, [attempt, id]);
  return {
    ...state,
    reload() {
      setState({ loading: true });
      setAttempt((n) => n + 1);
    },
  };
}

export function ReviewAccess() {
  const state = useReview();
  return state.data?.canReview ? (
    <a className="design-action" href="#/app/reviews">
      Catalog review
    </a>
  ) : null;
}

function ReviewEditor({ submission, onReload }) {
  const [decision, setDecision] = useState('');
  const [note, setNote] = useState('');
  const [verified, setVerified] = useState(false);
  const [draft, setDraft] = useState(() => ({
    productName: submission.productName,
    servingBasis: submission.servingBasis,
    grams: '',
    ...Object.fromEntries(
      Object.keys(fields).map((name) => [name, String(submission.nutrients[name] ?? '')]),
    ),
  }));
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState('');
  const controller = useRef(null);
  const request = useRef(null);
  const { pending, run } = usePendingAction();
  useEffect(() => () => controller.current?.abort(), []);

  function input(name) {
    return {
      value: draft[name],
      onChange: (event) => setDraft({ ...draft, [name]: event.target.value }),
    };
  }
  async function submit(event) {
    event.preventDefault();
    setError('');
    const approval = decision === 'approve';
    let product = null;
    if (approval) {
      const nutrients = {};
      for (const name of Object.keys(fields)) {
        const value = draft[name].trim();
        if (!value && name === 'sodium') nutrients[name] = null;
        else if (amountFormat.test(value) && Number(value) < 100000000)
          nutrients[name] = Number(value);
        else {
          setError(
            'Check the label amounts. Enter calories and all three macros. Sodium can be blank.',
          );
          return;
        }
      }
      const grams = draft.grams.trim();
      if (
        !verified ||
        !draft.productName.trim() ||
        !draft.servingBasis.trim() ||
        (grams && (!amountFormat.test(grams) || Number(grams) <= 0 || Number(grams) >= 100000000))
      ) {
        setError('Confirm you checked both photos and enter a valid product name and serving.');
        return;
      }
      product = {
        productName: draft.productName.trim(),
        servingBasis: draft.servingBasis.trim(),
        grams: grams ? Number(grams) : null,
        nutrients,
      };
    } else if (!decision || !note.trim()) {
      setError('Choose a decision and enter feedback for the submitter.');
      return;
    }
    const body = { revision: submission.revision, decision, note: note.trim(), product };
    const signature = JSON.stringify(body);
    if (request.current?.signature !== signature)
      request.current = { signature, key: crypto.randomUUID() };
    await run(async () => {
      const signal = new AbortController();
      controller.current = signal;
      try {
        const response = await accountRequest(`/reviews/${submission.id}`, {
          body: { ...body, requestKey: request.current.key },
          signal: signal.signal,
        });
        if (!signal.signal.aborted) setSaved(response.submission.status);
      } catch (failure) {
        if (signal.signal.aborted) return;
        setConflict(failure.status === 409);
        setError(
          failure.status === 409
            ? 'This review changed or the barcode is already in the catalog. Reload the review before continuing.'
            : 'The decision could not be saved. Your entries are kept. Try again.',
        );
      }
    });
  }

  if (saved || submission.status !== 'pending') {
    return (
      <p role="status">
        {
          {
            approved: 'Product published to the catalog.',
            rejected: 'Submission rejected.',
            'needs-review': 'Changes requested.',
          }[saved || submission.status]
        }
      </p>
    );
  }
  return (
    <form className="shared-form personal-panel" onSubmit={submit}>
      <fieldset disabled={pending || conflict}>
        <legend>Review decision</legend>
        <label>
          Decision
          <select required value={decision} onChange={(event) => setDecision(event.target.value)}>
            <option value="">Choose a decision</option>
            {Object.entries(actions).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {decision === 'approve' && (
          <>
            <label>
              Product name
              <input required maxLength={200} {...input('productName')} />
            </label>
            <label>
              Serving basis
              <input required maxLength={100} {...input('servingBasis')} />
            </label>
            <label>
              Serving weight (g, optional)
              <input inputMode="decimal" {...input('grams')} />
            </label>
            {Object.entries(fields).map(([name, label]) => (
              <label key={name}>
                {label}
                <input inputMode="decimal" required={name !== 'sodium'} {...input(name)} />
              </label>
            ))}
            <label>
              <input
                type="checkbox"
                checked={verified}
                onChange={(event) => setVerified(event.target.checked)}
              />
              I checked the package front and nutrition label.
            </label>
          </>
        )}
        <label>
          Feedback for submitter
          <textarea
            required={decision !== 'approve'}
            maxLength={2000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {conflict ? (
        <Button variant="secondary" onClick={onReload}>
          Reload review
        </Button>
      ) : (
        <Button
          type="submit"
          pending={pending}
          pendingLabel="Saving decision…"
          disabled={!decision}
        >
          {actions[decision] || 'Save decision'}
        </Button>
      )}
    </form>
  );
}

export default function CatalogReview({ id }) {
  const state = useReview(id);
  const submission = state.data?.submission;
  return (
    <>
      <h1>{id ? 'Review product submission' : 'Catalog review'}</h1>
      {state.loading ? (
        <LoadingState message="Loading review…" />
      ) : state.error && ![403, 404].includes(state.error.status) ? (
        <ErrorState message="Review could not load." onRetry={state.reload} />
      ) : state.error || state.data?.canReview === false ? (
        <EmptyState title="Review unavailable">
          This review is available to permitted reviewers.
        </EmptyState>
      ) : submission ? (
        <>
          <h2>{submission.productName || `Product with barcode ${submission.barcode}`}</h2>
          <p>Barcode {submission.barcode}</p>
          <div className="submissions__photos">
            <PrivatePhoto src={submission.photos.front} alt="Package front under review" />
            <PrivatePhoto src={submission.photos.label} alt="Nutrition label under review" />
          </div>
          <ReviewEditor submission={submission} onReload={state.reload} />
        </>
      ) : state.data?.submissions?.length ? (
        <ul>
          {state.data.submissions.map((item) => (
            <li key={item.id}>
              <a className="design-action" href={`#/app/reviews/${item.id}`}>
                {item.productName || `Product with barcode ${item.barcode}`}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="No pending submissions">
          New submissions appear here after upload.
        </EmptyState>
      )}
      <a className="design-action" href={id ? '#/app/reviews' : '#/app/submissions'}>
        {id ? 'Back to review queue' : 'Back to My submissions'}
      </a>
    </>
  );
}
