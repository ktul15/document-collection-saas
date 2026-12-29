import { expect, it, vi } from 'vitest';
import {
  canTransitionItem,
  canCompleteRequest,
} from '../src/modules/requests/request-state.js';
import {
  editRequestSchema,
  cancelRequestSchema,
} from '../src/modules/requests/request-schema.js';
import { withRequestRetry } from '../src/modules/requests/request-transaction.js';

it('allows exactly the specified item transitions, all requiring OPEN', () => {
  const statuses = [
    'MISSING',
    'PENDING_REVIEW',
    'REJECTED',
    'APPROVED',
  ] as const;
  const allowed = new Set([
    'MISSING:PENDING_REVIEW',
    'REJECTED:PENDING_REVIEW',
    'PENDING_REVIEW:APPROVED',
    'PENDING_REVIEW:REJECTED',
  ]);
  for (const state of ['OPEN', 'COMPLETED', 'CANCELLED'] as const)
    for (const from of statuses)
      for (const to of statuses)
        expect(canTransitionItem(state, from, to)).toBe(
          state === 'OPEN' && allowed.has(`${from}:${to}`),
        );
});
it('requires a nonempty fully approved set and OPEN to complete', () => {
  for (const state of ['OPEN', 'COMPLETED', 'CANCELLED'] as const) {
    expect(canCompleteRequest(state, [])).toBe(false);
    expect(canCompleteRequest(state, ['APPROVED', 'APPROVED'])).toBe(
      state === 'OPEN',
    );
    for (const status of ['MISSING', 'PENDING_REVIEW', 'REJECTED'] as const)
      expect(canCompleteRequest(state, ['APPROVED', status])).toBe(false);
  }
});
it('validates strict edits and cancellations without changing absent instructions', () => {
  expect(
    editRequestSchema.parse({ expectedRevision: 1, dueDate: '2026-12-31' }),
  ).toMatchObject({ expectedRevision: 1 });
  expect(
    editRequestSchema.parse({ expectedRevision: 1, instructions: ' ' })
      .instructions,
  ).toBe(null);
  for (const body of [
    {},
    { expectedRevision: 1 },
    { expectedRevision: 0, instructions: null },
    { expectedRevision: 1.5, instructions: null },
    { expectedRevision: 2147483648, instructions: null },
    { expectedRevision: 1, dueDate: '2026-02-29' },
    { expectedRevision: 1, title: 'New' },
    { expectedRevision: 1, items: [] },
    { expectedRevision: 1, state: 'COMPLETED' },
    { expectedRevision: 1, instructions: '\0' },
  ])
    expect(editRequestSchema.safeParse(body).success).toBe(false);
  for (const reason of ['', ' ', '\0', 'x'.repeat(4001), null])
    expect(
      cancelRequestSchema.safeParse({ expectedRevision: 1, reason }).success,
    ).toBe(false);
  expect(
    cancelRequestSchema.parse({ expectedRevision: 1, reason: ' Synthetic ' })
      .reason,
  ).toBe('Synthetic');
});
it.each([
  { code: 'P2034' },
  { code: 'P2010', meta: { code: '40P01' } },
  { code: 'P2010', meta: { code: '40001' } },
  {
    code: 'P2010',
    meta: {
      driverAdapterError: { cause: { kind: 'TransactionWriteConflict' } },
    },
  },
])(
  'retries recognized transaction conflicts and bounds exhaustion: %j',
  async (error) => {
    const work = vi.fn().mockRejectedValueOnce(error).mockResolvedValue('ok');
    expect(await withRequestRetry(work)).toBe('ok');
    expect(work).toHaveBeenCalledTimes(2);
    const exhausted = vi.fn().mockRejectedValue(error);
    await expect(withRequestRetry(exhausted)).rejects.toMatchObject({
      code: 'REQUEST_CONFLICT',
    });
    expect(exhausted).toHaveBeenCalledTimes(3);
  },
);
it('does not retry business, audit or unrelated database failures', async () => {
  for (const error of [
    { code: 'REQUEST_CONFLICT' },
    { code: 'P2002' },
    { code: 'P2010', meta: { code: '23514' } },
    new Error('audit failure'),
  ]) {
    const work = vi.fn().mockRejectedValue(error);
    await expect(withRequestRetry(work)).rejects.toBe(error);
    expect(work).toHaveBeenCalledTimes(1);
  }
});
