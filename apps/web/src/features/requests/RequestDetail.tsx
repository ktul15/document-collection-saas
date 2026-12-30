import { dashboardKey } from '../../api/dashboard';
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { pageSchema } from '../../api/clients';
import {
  clientRequestSummaryKey,
  editSchema,
  localDueDate,
  reasonSchema,
  requestApi,
  requestDetailSchema,
} from '../../api/requests';
import { ApiError, failureMessage } from '../../api/session';
import { Button } from '../../components/Button';
import { FormField } from '../../components/FormField';
import { editValues, type RequestDraftProps } from './request-draft';
const activitySchema = z.object({
  id: z.uuid(),
  action: z.enum(['request.created', 'request.updated', 'request.cancelled']),
  occurredAt: z.iso.datetime(),
});
export function RequestDetail({
  root,
  id,
  back,
  draft,
  updateDraft,
}: { root: string; id: string; back: () => void } & RequestDraftProps) {
  const client = useQueryClient();
  const lock = useRef(false);
  const notice = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const detail = useQuery({
    queryKey: ['request-detail', root, id],
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const { request } = z
        .object({ request: requestDetailSchema })
        .parse(await requestApi(`${root}/requests/${id}`, undefined, signal));
      if (request.id !== id) throw new ApiError();
      return request;
    },
  });
  const activity = useQuery({
    queryKey: ['request-activity', root, id, offset],
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      pageSchema(activitySchema).parse(
        await requestApi(
          `${root}/requests/${id}/activity?limit=20&offset=${offset}`,
          undefined,
          signal,
        ),
      ),
  });
  const saved = detail.data;
  const values =
    draft.edit?.id === id
      ? draft.edit
      : saved
        ? editValues(saved, localDueDate(saved))
        : null;
  const run = async (cancel = false) => {
    if (!saved || !values || lock.current || draft.pending || draft.conflict)
      return;
    const parsed = cancel
      ? reasonSchema.safeParse(draft.reason)
      : editSchema.safeParse({
          expectedRevision: values.revision,
          dueDate: values.dueDate,
          instructions: values.instructions,
        });
    if (!parsed.success) {
      updateDraft((c) => ({
        ...c,
        invalid: cancel
          ? ['reason']
          : parsed.error.issues.map((i) => String(i.path[0])),
        failure: 'Check the highlighted fields.',
      }));
      queueMicrotask(() => notice.current?.focus());
      return;
    }
    lock.current = true;
    // Retain original revision even if authority checks remount the editor.
    updateDraft((c) => ({
      ...c,
      edit: values,
      pending: true,
      failure: '',
      invalid: [],
      message: '',
    }));
    try {
      const result = z.object({ request: z.object({ id: z.uuid() }) }).parse(
        await requestApi(
          `${root}/requests/${id}${cancel ? '/cancel' : ''}`,
          cancel
            ? {
                expectedRevision: values.revision,
                reason: reasonSchema.parse(draft.reason),
              }
            : (parsed.data as object),
          undefined,
          cancel ? 'POST' : 'PATCH',
        ),
      );
      if (result.request.id !== id) throw new ApiError();
      await client.invalidateQueries({ queryKey: dashboardKey(root) });
      await client.invalidateQueries({ queryKey: ['requests', root] });
      await client.invalidateQueries({
        queryKey: clientRequestSummaryKey(root, saved.clientId),
        exact: true,
      });
      const latest = await detail.refetch();
      await activity.refetch();
      if (!latest.data || latest.isError) throw new ApiError();
      updateDraft((c) => ({
        ...c,
        edit: null,
        confirming: false,
        reason: '',
        message: cancel ? 'Request cancelled.' : 'Request saved.',
      }));
    } catch (error) {
      updateDraft((c) => ({
        ...c,
        conflict:
          error instanceof ApiError && error.status === 409
            ? 'REQUEST_CONFLICT'
            : c.conflict,
        invalid: error instanceof ApiError ? error.fields : [],
        failure:
          error instanceof ApiError && error.status === 409
            ? 'The request changed or is no longer open. Discard changes and refresh before deciding what to do next.'
            : `${failureMessage(error)} Refresh the request to check its saved state.`,
      }));
    } finally {
      lock.current = false;
      updateDraft((c) => ({ ...c, pending: false }));
      queueMicrotask(() => notice.current?.focus());
    }
  };
  const refresh = async () => {
    if (lock.current || draft.pending) return;
    lock.current = true;
    updateDraft((c) => ({ ...c, pending: true }));
    try {
      const result = await detail.refetch();
      await activity.refetch();
      if (result.isError) throw result.error;
      updateDraft((c) => ({
        ...c,
        edit: null,
        confirming: false,
        reason: '',
        conflict: '',
        failure: '',
        invalid: [],
        message: 'Latest request loaded. Unsaved changes discarded.',
      }));
    } catch (error) {
      updateDraft((c) => ({ ...c, failure: failureMessage(error) }));
    } finally {
      lock.current = false;
      updateDraft((c) => ({ ...c, pending: false }));
    }
  };
  return (
    <>
      <Button disabled={draft.pending} onClick={back}>
        Back to requests
      </Button>
      {draft.message && <p role="status">{draft.message}</p>}
      {draft.failure && (
        <div ref={notice} role="alert" tabIndex={-1}>
          {draft.failure}
        </div>
      )}
      {detail.isFetching ? (
        <p role="status">Loading request…</p>
      ) : detail.isError ? (
        <>
          <p role="alert">
            {detail.error instanceof ApiError && detail.error.status === 404
              ? 'This request is unavailable in this workspace. Go back to choose another request.'
              : failureMessage(detail.error)}
          </p>
          <Button onClick={() => void refresh()}>Retry request detail</Button>
        </>
      ) : (
        saved &&
        values && (
          <>
            <h3>{saved.title}</h3>
            <p>
              {saved.client.businessName} · {saved.periodLabel} · {saved.state}
            </p>
            <p>
              Due: {localDueDate(saved)} ({saved.dueDateTimezone}) ·{' '}
              {saved.overdue ? 'Overdue · ' : ''}
              {saved.progress.approved}/{saved.progress.total} approved
            </p>
            <p>{saved.instructions}</p>
            {saved.cancellationReason && (
              <p>Cancellation reason: {saved.cancellationReason}</p>
            )}
            <h4>Requested documents (saved snapshot)</h4>
            <ol>
              {saved.items.map((item) => (
                <li key={item.id}>
                  {item.label} · {item.status}
                  <p>{item.instructions}</p>
                </li>
              ))}
            </ol>
            <p>
              Uploads, submission history and review controls are unavailable
              until M4.
            </p>
            <Button disabled={draft.pending} onClick={() => void refresh()}>
              Discard changes and refresh request
            </Button>
            {saved.state === 'OPEN' && (
              <>
                <form
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run();
                  }}
                >
                  <fieldset disabled={draft.pending || Boolean(draft.conflict)}>
                    <legend>Edit request</legend>
                    <FormField
                      label="Edit due date"
                      type="date"
                      value={values.dueDate}
                      error={
                        draft.invalid.includes('dueDate')
                          ? 'Enter a valid date.'
                          : undefined
                      }
                      onChange={(e) =>
                        updateDraft((c) => ({
                          ...c,
                          edit: { ...values, dueDate: e.target.value },
                        }))
                      }
                    />
                    <FormField
                      label="Edit instructions"
                      value={values.instructions}
                      maxLength={4000}
                      error={
                        draft.invalid.includes('instructions')
                          ? 'Use at most 4000 characters without NUL.'
                          : undefined
                      }
                      onChange={(e) =>
                        updateDraft((c) => ({
                          ...c,
                          edit: { ...values, instructions: e.target.value },
                        }))
                      }
                    />
                    <Button type="submit">Save request changes</Button>
                  </fieldset>
                </form>
                <Button
                  disabled={draft.pending || Boolean(draft.conflict)}
                  onClick={() =>
                    updateDraft((c) => ({
                      ...c,
                      edit: values,
                      confirming: true,
                    }))
                  }
                >
                  Cancel request
                </Button>
                {draft.confirming && (
                  <fieldset disabled={draft.pending || Boolean(draft.conflict)}>
                    <legend>Confirm request cancellation</legend>
                    <p>
                      Cancellation is terminal. Create a new request if needed.
                    </p>
                    <FormField
                      label="Cancellation reason"
                      required
                      maxLength={4000}
                      value={draft.reason}
                      error={
                        draft.invalid.includes('reason')
                          ? 'Enter a reason of at most 4000 characters.'
                          : undefined
                      }
                      onChange={(e) =>
                        updateDraft((c) => ({ ...c, reason: e.target.value }))
                      }
                    />
                    <Button onClick={() => void run(true)}>
                      Confirm cancellation
                    </Button>
                    <Button
                      onClick={() =>
                        updateDraft((c) => ({
                          ...c,
                          confirming: false,
                          reason: '',
                        }))
                      }
                    >
                      Keep request
                    </Button>
                  </fieldset>
                )}
              </>
            )}
          </>
        )
      )}
      <h4>Request activity</h4>
      {activity.isFetching ? (
        <p role="status">Loading request activity…</p>
      ) : activity.isError ? (
        <>
          <p role="alert">{failureMessage(activity.error)}</p>
          <Button onClick={() => void activity.refetch()}>
            Retry request activity
          </Button>
        </>
      ) : (
        activity.data && (
          <>
            {!activity.data.items.length && <p>No request activity.</p>}
            <ul>
              {activity.data.items.map((item) => (
                <li key={item.id}>
                  {item.action} ·{' '}
                  <time dateTime={item.occurredAt}>{item.occurredAt}</time>
                </li>
              ))}
            </ul>
            <Button disabled={!offset} onClick={() => setOffset(offset - 20)}>
              Previous activity
            </Button>
            <span>{activity.data.total} events</span>
            <Button
              disabled={offset + 20 >= activity.data.total}
              onClick={() => setOffset(offset + 20)}
            >
              Next activity
            </Button>
          </>
        )
      )}
    </>
  );
}
