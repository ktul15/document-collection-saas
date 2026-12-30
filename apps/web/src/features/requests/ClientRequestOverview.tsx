import type { ClientRequestNavigation } from './request-draft';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { clientRequestSummaryKey, requestApi } from '../../api/requests';
import { failureMessage } from '../../api/session';
import { Button } from '../../components/Button';
const summarySchema = z.object({
  open: z.number(),
  completed: z.number(),
  outstandingItems: z.number(),
  overdue: z.number(),
  earliestDueAt: z.iso.datetime().nullable(),
  latestDueAt: z.iso.datetime().nullable(),
  recurringRules: z.object({ available: z.literal(false) }),
});
export function ClientRequestOverview({
  root,
  clientId,
  navigation,
}: {
  root: string;
  clientId: string;
  navigation: ClientRequestNavigation;
}) {
  const summary = useQuery({
    queryKey: clientRequestSummaryKey(root, clientId),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      summarySchema.parse(
        await requestApi(
          `${root}/clients/${clientId}/request-summary`,
          undefined,
          signal,
        ),
      ),
  });
  return (
    <section aria-label="Client request overview">
      <h4>Client request overview</h4>
      {summary.isFetching ? (
        <p role="status">Loading request overview…</p>
      ) : summary.isError ? (
        <>
          <p role="alert">{failureMessage(summary.error)}</p>
          <Button onClick={() => void summary.refetch()}>
            Retry request overview
          </Button>
        </>
      ) : (
        summary.data && (
          <>
            <p>
              {summary.data.open} open · {summary.data.completed} completed ·{' '}
              {summary.data.outstandingItems} outstanding items ·{' '}
              {summary.data.overdue} overdue
            </p>
            <p>
              Open due dates: {summary.data.earliestDueAt ?? 'None'} –{' '}
              {summary.data.latestDueAt ?? 'None'}
            </p>
            <p>Recurring rules unavailable until M5.</p>
            <Button
              disabled={navigation.pending}
              onClick={() => navigation.view(clientId)}
            >
              View client requests
            </Button>
          </>
        )
      )}
    </section>
  );
}
