import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import ConnectionComparison from './ConnectionComparison.jsx';
import { accountRequest } from '../../services/accounts.js';
vi.mock('../../services/accounts.js', () => ({ accountRequest: vi.fn() }));
const date = '2026-12-07';
const next = '2026-12-08';
it('compares the same calendar date in two local zones without treating missing or unshared data as a failure', async () => {
  const user = userEvent.setup();
  accountRequest.mockResolvedValue({
    you: {
      name: 'You',
      timeZone: 'America/Denver',
      days: [
        { date, state: 'met', distance: 20 },
        { date: next, state: 'no-goal' },
      ],
    },
    friend: {
      name: 'Robin',
      timeZone: 'Asia/Tokyo',
      days: [
        { date, state: 'not-shared' },
        { date: next, state: 'incomplete' },
      ],
    },
  });
  render(<ConnectionComparison id="friend" date={date} />);
  const friend = await screen.findByRole('region', { name: 'Connection progress' });
  expect(within(friend).getByText('Not shared')).toBeVisible();
  expect(within(friend).getByText(/Asia\/Tokyo/)).toBeVisible();
  expect(
    within(screen.getByRole('region', { name: 'Your progress' })).getByText(/Goal met · 20 kcal/),
  ).toBeVisible();
  await user.selectOptions(screen.getByLabelText('Compare date'), next);
  expect(within(friend).getByText('Incomplete nutrition data')).toBeVisible();
  await user.click(screen.getByText('List all dates in this month'));
  expect(screen.getByRole('button', { name: date })).toBeVisible();
});
it('offers a neutral state when access is revoked', async () => {
  accountRequest.mockRejectedValue({ status: 404 });
  render(<ConnectionComparison id="friend" date={date} />);
  expect(await screen.findByText('Comparison unavailable')).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Connection progress' })).not.toBeInTheDocument();
});
