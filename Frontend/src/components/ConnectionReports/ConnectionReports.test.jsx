import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import ConnectionReports from './ConnectionReports.jsx';
import { accountRequest } from '../../services/accounts.js';
vi.mock('../../services/accounts.js', () => ({ accountRequest: vi.fn() }));
it('shows a retry for the private report queue and then displays reported details', async () => {
  accountRequest.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({
    reports: [
      {
        id: 'a',
        reason: 'unsafe-content',
        reporter: 'Avery',
        reported: 'Robin',
        details: 'Synthetic review detail',
        createdAt: '2026-12-07T20:00Z',
      },
    ],
  });
  render(<ConnectionReports />);
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Synthetic review detail')).toBeVisible();
  expect(screen.getByText('From Avery about Robin')).toBeVisible();
});
