import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { dashboardKey, dashboardSchema } from '../../api/dashboard';
import { requestApi } from '../../api/requests';
import { failureMessage } from '../../api/session';
import { Button } from '../../components/Button';

export function DashboardPanel({
  organizationId,
  timezone,
  pending,
  navigate,
}: {
  organizationId: string;
  timezone: string;
  pending: boolean;
  navigate: (filters: string) => void;
}) {
  const [offset, setOffset] = useState(0);
  const root = `/organizations/${organizationId}`;
  const dashboard = useQuery({
    queryKey: [...dashboardKey(root), offset],
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      dashboardSchema.parse(
        await requestApi(
          `${root}/dashboard?limit=10&offset=${offset}`,
          undefined,
          signal,
        ),
      ),
  });
  const date = (value: string) =>
    new Intl.DateTimeFormat(undefined, {
      timeZone: timezone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  const view = (filters: Record<string, string>) =>
    navigate(new URLSearchParams(filters).toString());
  const data = dashboard.data;
  return (
    <section className="client-management" aria-labelledby="dashboard-heading">
      <h2 id="dashboard-heading">Overview</h2>
      {dashboard.isFetching ? (
        <p role="status">Loading dashboard…</p>
      ) : dashboard.isError ? (
        <>
          <p role="alert">
            Dashboard could not be loaded. {failureMessage(dashboard.error)}
          </p>
          <Button onClick={() => void dashboard.refetch()}>
            Retry dashboard
          </Button>
        </>
      ) : (
        data && (
          <>
            <p>
              As of {date(data.asOf)} ({timezone}).
            </p>
            <div className="dashboard-metrics">
              <Button
                disabled={pending}
                onClick={() => view({ status: 'OPEN' })}
              >
                Open requests: {data.counts.open}
              </Button>
              <Button
                disabled={pending}
                onClick={() =>
                  view({
                    status: 'OPEN',
                    dueTo: new Date(Date.parse(data.asOf) - 1).toISOString(),
                  })
                }
              >
                Overdue open requests: {data.counts.overdue}
              </Button>
              <Button
                disabled={pending}
                onClick={() => view({ status: 'COMPLETED' })}
              >
                Completed requests: {data.counts.completed}
              </Button>
              <Button
                disabled={pending}
                onClick={() => view({ status: 'OPEN' })}
              >
                Pending review items: {data.counts.pendingReview} · View open
                requests
              </Button>
            </div>
            <p>
              Review and uploads arrive in M4. Progress uses saved item states;
              canceled requests are excluded.
            </p>
            <h3>Upcoming due dates</h3>
            {!data.upcoming.length && <p>No upcoming open requests.</p>}
            <ul>
              {data.upcoming.map((item) => (
                <li key={item.id}>
                  <Button
                    disabled={pending}
                    onClick={() => view({ request: item.id })}
                  >
                    {item.title}
                  </Button>
                  <p>
                    {item.client.businessName} · Due {date(item.dueAt)} (
                    {timezone})
                  </p>
                </li>
              ))}
            </ul>
            <h3>Client progress</h3>
            {!data.clients.items.length && <p>No clients on this page.</p>}
            <ul>
              {data.clients.items.map((item) => (
                <li key={item.id}>
                  <Button
                    disabled={pending}
                    onClick={() => view({ clientId: item.id })}
                  >
                    {item.businessName} · View requests
                  </Button>
                  <p>
                    {item.progress.approved}/{item.progress.total} approved ·{' '}
                    {item.overdue} overdue open
                    {item.archivedAt ? ' · Archived' : ''}
                  </p>
                </li>
              ))}
            </ul>
            <nav aria-label="Dashboard client pagination">
              <Button
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - 10))}
              >
                Previous dashboard clients
              </Button>
              <span>{data.clients.total} clients</span>
              <Button
                disabled={
                  offset + 10 >= data.clients.total || offset + 10 > 1000000
                }
                onClick={() => setOffset(offset + 10)}
              >
                Next dashboard clients
              </Button>
            </nav>
            <h3>Recent request activity</h3>
            {!data.recentActivity.length && <p>No recent request activity.</p>}
            <ul>
              {data.recentActivity.map((item) => (
                <li key={item.id}>
                  <Button
                    disabled={pending}
                    onClick={() => view({ request: item.entityId })}
                  >
                    {item.requestTitle} · {item.action} ·{' '}
                    {date(item.occurredAt)}
                  </Button>
                </li>
              ))}
            </ul>
            <Button onClick={() => void dashboard.refetch()}>
              Refresh dashboard
            </Button>
          </>
        )
      )}
    </section>
  );
}
