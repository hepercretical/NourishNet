import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import CatalogReview, { ReviewAccess } from './CatalogReview.jsx';
import { accountRequest } from '../../services/accounts.js';

vi.mock('../../services/accounts.js', () => ({ accountRequest: vi.fn() }));
const id = 'c1234567-1234-4321-8123-123456789abc';
const submission = {
  id,
  status: 'pending',
  barcode: '00030000010402',
  productName: 'Whole Grain Oats',
  servingBasis: '1/2 cup',
  revision: 2,
  nutrients: { calories: 150, protein: 5, fat: 3, carbohydrates: 27, sodium: null },
  photos: { front: `/api/reviews/${id}/photos/front`, label: `/api/reviews/${id}/photos/label` },
};

it('only exposes the catalog review link after authorization', async () => {
  accountRequest.mockResolvedValueOnce({ canReview: false, submissions: [] });
  const first = render(<ReviewAccess />);
  expect(screen.queryByRole('link', { name: 'Catalog review' })).not.toBeInTheDocument();
  first.unmount();
  accountRequest.mockResolvedValueOnce({ canReview: true, submissions: [] });
  render(<ReviewAccess />);
  expect(await screen.findByRole('link', { name: 'Catalog review' })).toHaveAttribute(
    'href',
    '#/app/reviews',
  );
});

it('loads the review queue, retries and opens a real submission', async () => {
  accountRequest
    .mockRejectedValueOnce(new Error('private'))
    .mockResolvedValueOnce({ canReview: true, submissions: [submission] });
  render(<CatalogReview />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading review');
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('link', { name: 'Whole Grain Oats' })).toHaveAttribute(
    'href',
    `#/app/reviews/${id}`,
  );
});

it('shows the private photos, requires their confirmation and retries the same approval after failure', async () => {
  const user = userEvent.setup();
  accountRequest
    .mockResolvedValueOnce({ submission })
    .mockRejectedValueOnce(new Error('private diagnostic'))
    .mockResolvedValueOnce({ submission: { ...submission, status: 'approved' } });
  render(<CatalogReview id={id} />);
  expect(await screen.findByRole('img', { name: 'Nutrition label under review' })).toHaveAttribute(
    'src',
    submission.photos.label,
  );
  expect(screen.getByRole('img', { name: 'Package front under review' })).toBeVisible();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Decision' }), 'approve');
  const approve = screen.getByRole('button', { name: 'Approve and publish' });
  await user.click(approve);
  expect(screen.getByRole('alert')).toHaveTextContent('Confirm you checked both photos');
  await user.click(
    screen.getByRole('checkbox', { name: 'I checked the package front and nutrition label.' }),
  );
  await user.click(approve);
  expect(await screen.findByRole('alert')).toHaveTextContent('Your entries are kept');
  await user.click(approve);
  expect(await screen.findByRole('status')).toHaveTextContent('Product published');
  const [first, second] = accountRequest.mock.calls
    .map(([, options]) => options.body)
    .filter(Boolean);
  expect(first).toEqual(second);
  expect(first.product.nutrients.sodium).toBeNull();
});
