import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import Connections from './Connections.jsx';
import { accountRequest } from '../../services/accounts.js';
vi.mock('../../services/accounts.js', () => ({ accountRequest: vi.fn() }));
const row = {
  id: 'friend',
  name: 'Robin',
  status: 'pending',
  revision: 1,
  outgoing: false,
  shared: [],
};
const accepted = { ...row, status: 'accepted', revision: 2 };

it('shows requests, accepts without sharing, then saves only selected fields', async () => {
  const list = (connection) => ({ connections: [connection], canModerate: false });
  accountRequest
    .mockResolvedValueOnce(list(row))
    .mockResolvedValueOnce({ saved: true })
    .mockResolvedValueOnce(list(accepted))
    .mockResolvedValueOnce({ saved: true })
    .mockResolvedValueOnce(list({ ...accepted, shared: ['outcome'], revision: 3 }))
    .mockResolvedValueOnce({ saved: true })
    .mockResolvedValueOnce(list({ ...accepted, revision: 4 }));
  const user = userEvent.setup();
  render(<Connections date="2026-12-07" />);
  await user.click(await screen.findByRole('button', { name: 'Accept request' }));
  expect(await screen.findByText('Sharing with Robin: Off')).toBeVisible();
  expect(screen.getByRole('checkbox', { name: 'Daily goal outcome' })).not.toBeChecked();
  await user.click(screen.getByRole('checkbox', { name: 'Daily goal outcome' }));
  await user.click(screen.getByRole('button', { name: 'Save sharing choices' }));
  expect(await screen.findByText('Sharing with Robin: Daily goal outcome')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Revoke sharing' }));
  expect(await screen.findByText('Sharing with Robin: Off')).toBeVisible();
  const mutations = accountRequest.mock.calls.map(([, options]) => options.body).filter(Boolean);
  expect(mutations.map(({ action, fields }) => [action, fields])).toEqual([
    ['accept', undefined],
    ['share', ['outcome']],
    ['share', []],
  ]);
});

it('retries a failed invitation with the same request key', async () => {
  const invitation = { code: 'example-code', expiresAt: '2026-12-08T23:00:00Z' };
  accountRequest
    .mockResolvedValueOnce({ connections: [] })
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(invitation);
  const user = userEvent.setup();
  render(<Connections date="2026-12-07" />);
  const create = await screen.findByRole('button', { name: 'Create private invitation' });
  await user.click(create);
  expect(await screen.findByRole('alert')).toHaveTextContent('Try again');
  await user.click(create);
  expect(await screen.findByLabelText('Your invitation code')).toHaveValue(invitation.code);
  expect(accountRequest.mock.calls[1][1].body).toEqual(accountRequest.mock.calls[2][1].body);
});
