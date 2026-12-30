import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { pageSchema } from '../../api/clients';
import { requestApi, requestSummarySchema } from '../../api/requests';
import { ApiError, failureMessage } from '../../api/session';
import { Button } from '../../components/Button';
import { FormField } from '../../components/FormField';
import { RequestCreate } from './RequestCreate';
import { RequestDetail } from './RequestDetail';
import { emptyRequestDraft, type RequestDraftProps } from './request-draft';
import { parseRequestNavigation } from './request-navigation';

export function RequestsPanel({
  organizationId,
  timezone,
  draft,
  updateDraft,
}: { organizationId: string; timezone: string } & RequestDraftProps) {
  const [params, setParams] = useSearchParams();
  const parsed = parseRequestNavigation(params);
  const nav = parsed.success ? parsed.data : {};
  const hasUnsavedWork =
    draft.creating || Boolean(draft.edit) || draft.confirming;
  const requestedNavigation =
    draft.requestedNavigation ??
    (draft.requestedClientId
      ? new URLSearchParams({ clientId: draft.requestedClientId }).toString()
      : null);
  useEffect(() => {
    if (requestedNavigation === null || draft.pending || hasUnsavedWork) return;
    setParams(new URLSearchParams(requestedNavigation));
    updateDraft(() => emptyRequestDraft());
    document.getElementById('requests-heading')?.scrollIntoView?.();
  }, [
    requestedNavigation,
    draft.pending,
    hasUnsavedWork,
    setParams,
    updateDraft,
  ]);
  useEffect(() => {
    if (!draft.createdId) return;
    const next = new URLSearchParams(params);
    next.set('request', draft.createdId);
    setParams(next);
    updateDraft((c) => ({ ...c, createdId: null }));
  }, [draft.createdId, params, setParams, updateDraft]);
  const root = `/organizations/${organizationId}`;
  const query = new URLSearchParams({
    limit: '20',
    offset: String(nav.offset ?? 0),
  });
  for (const key of [
    'search',
    'status',
    'clientId',
    'dueFrom',
    'dueTo',
  ] as const)
    if (nav[key]) query.set(key, nav[key]);
  const list = useQuery({
    queryKey: ['requests', root, query.toString()],
    enabled: parsed.success && !nav.request && !draft.creating,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      pageSchema(requestSummarySchema).parse(
        await requestApi(`${root}/requests?${query}`, undefined, signal),
      ),
  });
  const navigate = (next: URLSearchParams) => {
    setParams(next);
    updateDraft(() => emptyRequestDraft());
  };
  return (
    <section className="client-management" aria-labelledby="requests-heading">
      <h2 id="requests-heading">Requests</h2>
      {requestedNavigation !== null && hasUnsavedWork && (
        <fieldset disabled={draft.pending}>
          <legend>Confirm request navigation</legend>
          <p>
            Discard unsaved request work and view{' '}
            {draft.requestedClientId
              ? "this client's requests"
              : 'dashboard requests'}
            ? Any uncertain creation retry key will be lost. Check the saved
            list before creating another request.
          </p>
          <Button
            onClick={() => {
              navigate(new URLSearchParams(requestedNavigation));
              document.getElementById('requests-heading')?.scrollIntoView?.();
            }}
          >
            Discard draft and view{' '}
            {draft.requestedClientId ? 'client' : 'dashboard'} requests
          </Button>
          <Button
            onClick={() =>
              updateDraft((c) => ({
                ...c,
                requestedClientId: null,
                requestedNavigation: null,
              }))
            }
          >
            Keep request draft
          </Button>
        </fieldset>
      )}
      {!parsed.success ? (
        <>
          <p role="alert">
            Invalid request navigation or filters. Reset them to continue.
          </p>
          <Button onClick={() => navigate(new URLSearchParams())}>
            Reset request filters
          </Button>
        </>
      ) : draft.creating ? (
        <RequestCreate
          root={root}
          timezone={timezone}
          draft={draft}
          updateDraft={updateDraft}
        />
      ) : nav.request ? (
        <RequestDetail
          key={nav.request}
          root={root}
          id={nav.request}
          draft={draft}
          updateDraft={updateDraft}
          back={() => {
            const next = new URLSearchParams(params);
            next.delete('request');
            navigate(next);
          }}
        />
      ) : (
        <>
          {draft.message && <p role="status">{draft.message}</p>}
          <Button
            onClick={() =>
              updateDraft(() => ({ ...emptyRequestDraft(), creating: true }))
            }
          >
            Create request
          </Button>
          <form
            key={params.toString()}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              const next = new URLSearchParams();
              for (const [key, value] of new FormData(event.currentTarget))
                if (typeof value === 'string' && value.trim())
                  next.set(key, value.trim());
              navigate(next);
            }}
          >
            <FormField
              label="Search requests"
              name="search"
              maxLength={160}
              defaultValue={nav.search ?? ''}
            />
            <label>
              Request status
              <select name="status" defaultValue={nav.status ?? 'all'}>
                <option value="all">All</option>
                <option value="OPEN">Open</option>
                <option value="COMPLETED">Completed</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
            </label>
            <FormField
              label="Filter client ID"
              name="clientId"
              defaultValue={nav.clientId ?? ''}
              hint="Select a client overview below or enter a client UUID."
            />
            <FormField
              label="Due from (ISO timestamp)"
              name="dueFrom"
              defaultValue={nav.dueFrom ?? ''}
              hint="For example: 2027-01-01T00:00:00Z"
            />
            <FormField
              label="Due to (ISO timestamp)"
              name="dueTo"
              defaultValue={nav.dueTo ?? ''}
            />
            <Button type="submit">Filter requests</Button>
            <Button
              type="button"
              onClick={() => navigate(new URLSearchParams())}
            >
              Reset request filters
            </Button>
          </form>
          {list.isFetching ? (
            <p role="status">Loading requests…</p>
          ) : list.isError ? (
            <>
              <p role="alert">
                {list.error instanceof ApiError && list.error.status === 404
                  ? 'This client filter is unavailable in this workspace. Reset request filters to continue.'
                  : `Requests could not be loaded. ${failureMessage(list.error)}`}
              </p>
              <Button onClick={() => void list.refetch()}>
                Retry requests
              </Button>
            </>
          ) : (
            list.data && (
              <>
                {!list.data.items.length && (
                  <p>No requests match these filters.</p>
                )}
                <ul>
                  {list.data.items.map((item) => (
                    <li key={item.id}>
                      <Button
                        onClick={() => {
                          const next = new URLSearchParams(params);
                          next.set('request', item.id);
                          navigate(next);
                        }}
                      >
                        {item.title}
                      </Button>
                      <p>
                        {item.client.businessName} · {item.periodLabel} ·{' '}
                        {item.state} · {item.overdue ? 'Overdue · ' : ''}
                        {item.progress.approved}/{item.progress.total} approved
                        · Due {item.dueAt} ({item.dueDateTimezone})
                      </p>
                    </li>
                  ))}
                </ul>
                <nav aria-label="Request pagination">
                  <Button
                    disabled={!nav.offset}
                    onClick={() => {
                      const next = new URLSearchParams(params);
                      next.set(
                        'offset',
                        String(Math.max(0, (nav.offset ?? 0) - 20)),
                      );
                      navigate(next);
                    }}
                  >
                    Previous requests
                  </Button>
                  <span>
                    {list.data.total > (nav.offset ?? 0)
                      ? `${(nav.offset ?? 0) + 1}–${Math.min((nav.offset ?? 0) + 20, list.data.total)} of ${list.data.total}`
                      : '0 results'}
                  </span>
                  <Button
                    disabled={
                      (nav.offset ?? 0) + 20 >= list.data.total ||
                      (nav.offset ?? 0) + 20 > 1000000
                    }
                    onClick={() => {
                      const next = new URLSearchParams(params);
                      next.set('offset', String((nav.offset ?? 0) + 20));
                      navigate(next);
                    }}
                  >
                    Next requests
                  </Button>
                </nav>
              </>
            )
          )}
        </>
      )}
    </section>
  );
}
