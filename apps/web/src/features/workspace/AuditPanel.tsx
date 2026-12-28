import { useQuery } from '@tanstack/react-query';
import { auditActions, auditEntities, auditEventSchema } from '../../api/audit';
import { clientRequest, pageSchema } from '../../api/clients';
import { failureMessage } from '../../api/session';
import { Button } from '../../components/Button';

import { emptyAuditNavigation, type AuditNavigation } from './audit-navigation';

export function AuditPanel({
  organizationId,
  navigation,
  updateNavigation,
}: {
  organizationId: string;
  navigation: AuditNavigation;
  updateNavigation: (
    update: (current: AuditNavigation) => AuditNavigation,
  ) => void;
}) {
  const { filters, applied, offset, invalid } = navigation;
  const setFilters = (value: AuditNavigation['filters']) =>
    updateNavigation((current) => ({ ...current, filters: value }));
  const setOffset = (value: number) =>
    updateNavigation((current) => ({ ...current, offset: value }));
  const query = new URLSearchParams({ limit: '20', offset: String(offset) });
  if (applied.action) query.set('action', applied.action);
  if (applied.entityType) query.set('entityType', applied.entityType);
  if (applied.from) query.set('from', `${applied.from}T00:00:00.000Z`);
  if (applied.to) query.set('to', `${applied.to}T23:59:59.999Z`);
  const events = useQuery({
    queryKey: ['audit-events', organizationId, query.toString()],
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      pageSchema(auditEventSchema).parse(
        await clientRequest(
          `/organizations/${organizationId}/audit-events?${query}`,
          undefined,
          signal,
        ),
      ),
  });
  return (
    <section className="client-management" aria-labelledby="audit-heading">
      <h2 id="audit-heading">Audit history</h2>
      <p>
        Read-only workspace history, newest first. Dates and timestamps use UTC.
        Account details and private content are excluded.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (filters.from && filters.to && filters.from > filters.to) {
            updateNavigation((current) => ({ ...current, invalid: true }));
            return;
          }
          updateNavigation((current) => ({
            ...current,
            invalid: false,
            offset: 0,
            applied: { ...filters },
          }));
        }}
      >
        <label>
          Audit action{' '}
          <select
            value={filters.action}
            onChange={(e) => setFilters({ ...filters, action: e.target.value })}
          >
            <option value="">All actions</option>
            {auditActions.map((action) => (
              <option key={action}>{action}</option>
            ))}
          </select>
        </label>
        <label>
          Audit entity{' '}
          <select
            value={filters.entityType}
            onChange={(e) =>
              setFilters({ ...filters, entityType: e.target.value })
            }
          >
            <option value="">All entities</option>
            {auditEntities.map((entity) => (
              <option key={entity}>{entity}</option>
            ))}
          </select>
        </label>
        <label>
          From date (UTC){' '}
          <input
            type="date"
            min="0001-01-01"
            max="9999-12-31"
            value={filters.from}
            onChange={(e) => setFilters({ ...filters, from: e.target.value })}
          />
        </label>
        <label>
          To date (UTC){' '}
          <input
            type="date"
            min="0001-01-01"
            max="9999-12-31"
            value={filters.to}
            onChange={(e) => setFilters({ ...filters, to: e.target.value })}
          />
        </label>
        {invalid && <p role="alert">From date must be on or before to date.</p>}
        <Button type="submit">Apply audit filters</Button>
        <Button
          onClick={() => {
            updateNavigation(emptyAuditNavigation);
          }}
        >
          Reset audit filters
        </Button>
      </form>
      {events.isFetching ? (
        <p role="status">Loading audit history…</p>
      ) : events.isError ? (
        <>
          <p role="alert">
            Audit history could not be loaded. {failureMessage(events.error)}
          </p>
          <Button onClick={() => void events.refetch()}>
            Retry audit history
          </Button>
        </>
      ) : (
        events.data && (
          <>
            {!events.data.items.length && (
              <p>No audit events match these filters.</p>
            )}
            <ul>
              {events.data.items.map((event) => (
                <li key={event.id}>
                  <p>
                    <time dateTime={event.occurredAt}>{event.occurredAt}</time>{' '}
                    · {event.action}
                  </p>
                  <p>
                    Actor:{' '}
                    {event.actorType === 'SYSTEM'
                      ? 'System'
                      : `User ${event.actorId}`}
                  </p>
                  <p>
                    Entity: {event.entityType} · {event.entityId}
                  </p>
                  {Object.entries(event.metadata).map(([key, value]) => (
                    <p key={key}>
                      {key}: {String(value)}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
            <nav aria-label="Audit pages">
              <Button
                disabled={!offset}
                onClick={() => setOffset(Math.max(0, offset - 20))}
              >
                Previous
              </Button>
              <span>
                {events.data.total > offset
                  ? `${offset + 1}–${Math.min(offset + 20, events.data.total)} of ${events.data.total}`
                  : '0 results'}
              </span>
              <Button
                disabled={
                  offset + 20 >= events.data.total || offset + 20 > 1000000
                }
                onClick={() => setOffset(offset + 20)}
              >
                Next
              </Button>
            </nav>
          </>
        )
      )}
    </section>
  );
}
