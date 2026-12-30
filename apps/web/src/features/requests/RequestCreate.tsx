import { dashboardKey } from '../../api/dashboard';
import { useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  clientRequestSummaryKey,
  notificationMessage,
  receiptSchema,
  requestApi,
} from '../../api/requests';
import { ApiError, failureMessage } from '../../api/session';
import { templateResponseSchema } from '../../api/templates';
import { Button } from '../../components/Button';
import { FormField } from '../../components/FormField';
import { ActivePicker } from './ActivePicker';
import {
  emptyRequestDraft,
  parseCreationDraft,
  type RequestDraftProps,
} from './request-draft';

export function RequestCreate({
  root,
  timezone,
  draft,
  updateDraft,
}: {
  root: string;
  timezone: string;
} & RequestDraftProps) {
  const client = useQueryClient();
  const currentInput = parseCreationDraft(draft);
  const unchangedAttempt =
    currentInput.success &&
    JSON.stringify(currentInput.data) === draft.attempt?.payload;
  const lock = useRef(false);
  const notice = useRef<HTMLDivElement>(null);
  const run = async (preview = false) => {
    if (lock.current || draft.pending) return;
    lock.current = true;
    updateDraft((c) => ({ ...c, pending: true, failure: '', invalid: [] }));
    try {
      if (preview) {
        const { template } = templateResponseSchema.parse(
          await requestApi(`${root}/templates/${draft.templateId}`),
        );
        if (template.id !== draft.templateId || template.archivedAt)
          throw new ApiError(404);
        updateDraft((c) => {
          const next = { ...c, preview: template };
          const parsed = parseCreationDraft(next);
          const changed =
            parsed.success &&
            JSON.stringify(parsed.data) !== c.attempt?.payload;
          return {
            ...next,
            conflict:
              changed || c.conflict === 'TEMPLATE_CONFLICT' ? '' : c.conflict,
            message: 'Preview refreshed. Review the items before creating.',
          };
        });
      } else {
        const parsed = parseCreationDraft(draft);
        if (
          !parsed.success ||
          !draft.preview ||
          draft.preview.id !== draft.templateId
        ) {
          updateDraft((c) => ({
            ...c,
            invalid: parsed.success
              ? ['templateId']
              : parsed.error.issues.map((i) => String(i.path[0])),
            failure:
              'Check the highlighted fields and load a current template preview.',
          }));
          return;
        }
        const payload = JSON.stringify(parsed.data);
        // Keep the original receipt window conservative: never silently replay an expired attempt.
        if (
          draft.attempt?.payload === payload &&
          Date.now() - draft.attempt.startedAt >= 24 * 60 * 60 * 1000
        ) {
          updateDraft((c) => ({
            ...c,
            failure:
              'The retry window has expired. Check the request list before starting a new request.',
            conflict: 'EXPIRED',
          }));
          return;
        }
        const attempt =
          draft.attempt?.payload === payload
            ? draft.attempt
            : { payload, key: crypto.randomUUID(), startedAt: Date.now() };
        updateDraft((c) => ({ ...c, attempt }));
        const receipt = receiptSchema.parse(
          await requestApi(
            `${root}/requests`,
            parsed.data,
            undefined,
            'POST',
            attempt.key,
          ),
        );
        await client.invalidateQueries({ queryKey: dashboardKey(root) });
        await client.invalidateQueries({ queryKey: ['requests', root] });
        await client.invalidateQueries({
          queryKey: clientRequestSummaryKey(root, parsed.data.clientId),
          exact: true,
        });
        updateDraft(() => ({
          ...emptyRequestDraft(),
          message: notificationMessage[receipt.notification.status],
          createdId: receipt.request.id,
        }));
      }
    } catch (error) {
      const code = error instanceof ApiError ? error.code : '';
      updateDraft((c) => ({
        ...c,
        conflict:
          code === 'TEMPLATE_CONFLICT' || code === 'IDEMPOTENCY_CONFLICT'
            ? code
            : c.conflict,
        invalid: error instanceof ApiError ? error.fields : [],
        failure:
          code === 'TEMPLATE_CONFLICT'
            ? 'The template changed. Refresh the preview and review it before creating.'
            : code === 'IDEMPOTENCY_CONFLICT'
              ? 'This retry key conflicts with saved content. Check the request list before explicitly starting a new attempt.'
              : `${failureMessage(error)} Retry unchanged content with the same key; changing any field starts a new attempt.`,
      }));
    } finally {
      lock.current = false;
      updateDraft((c) => ({ ...c, pending: false }));
      queueMicrotask(() => notice.current?.focus());
    }
  };
  const set = (
    key:
      | 'clientId'
      | 'templateId'
      | 'title'
      | 'periodLabel'
      | 'dueDate'
      | 'instructions',
    value: string,
  ) =>
    updateDraft((c) => {
      const next = {
        ...c,
        [key]: value,
        invalid: [],
        message: '',
        ...(key === 'templateId' ? { preview: null } : {}),
      };
      const parsed = parseCreationDraft(next);
      const changed =
        parsed.success && JSON.stringify(parsed.data) !== c.attempt?.payload;
      return { ...next, conflict: changed || !c.attempt ? '' : c.conflict };
    });
  return (
    <>
      <Button
        disabled={draft.pending}
        onClick={() => updateDraft(() => emptyRequestDraft())}
      >
        Back to requests
      </Button>
      <h3>Create request</h3>
      <p>
        Due date uses {timezone}. Changes after an uncertain result can create
        another request; check the list first.
      </p>
      {draft.failure && (
        <div ref={notice} role="alert" tabIndex={-1}>
          {draft.failure}
        </div>
      )}
      {draft.message && <p role="status">{draft.message}</p>}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.conflict) void run();
        }}
      >
        <fieldset disabled={draft.pending}>
          <ActivePicker
            root={root}
            kind="clients"
            value={draft.clientId}
            change={(v) => set('clientId', v)}
          />
          <ActivePicker
            root={root}
            kind="templates"
            value={draft.templateId}
            change={(v) => set('templateId', v)}
          />
          {(draft.invalid.includes('clientId') ||
            draft.invalid.includes('templateId') ||
            draft.invalid.includes('expectedTemplateRevision')) && (
            <p role="alert">
              Choose an active client and template, then load its preview.
            </p>
          )}
          <Button
            type="button"
            disabled={!draft.templateId}
            onClick={() => void run(true)}
          >
            Refresh template preview
          </Button>
          {draft.preview && (
            <div>
              <h4>Template preview · Revision {draft.preview.revision}</h4>
              <p>{draft.preview.description}</p>
              <ol>
                {draft.preview.items.map((i) => (
                  <li key={i.id}>
                    {i.label}
                    <p>{i.instructions}</p>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {(['title', 'periodLabel', 'dueDate', 'instructions'] as const).map(
            (key, index) => (
              <FormField
                key={key}
                label={
                  [
                    'Request title',
                    'Period label',
                    'Request due date',
                    'Request instructions',
                  ][index]!
                }
                type={key === 'dueDate' ? 'date' : 'text'}
                maxLength={key === 'instructions' ? 4000 : 160}
                value={draft[key]}
                error={
                  draft.invalid.includes(key)
                    ? 'Enter a valid value within the field limit.'
                    : undefined
                }
                onChange={(e) => set(key, e.target.value)}
              />
            ),
          )}
          <Button
            type="submit"
            disabled={Boolean(draft.conflict) || !draft.preview}
          >
            {draft.pending
              ? 'Working…'
              : unchangedAttempt
                ? 'Retry request creation'
                : 'Save request'}
          </Button>
          {(draft.conflict === 'IDEMPOTENCY_CONFLICT' ||
            draft.conflict === 'EXPIRED') && (
            <Button
              type="button"
              onClick={() =>
                updateDraft((c) => ({
                  ...c,
                  attempt: null,
                  conflict: '',
                  failure: '',
                  message:
                    'New attempt selected. Check for an existing saved request before submitting.',
                }))
              }
            >
              Start new creation attempt
            </Button>
          )}
        </fieldset>
      </form>
    </>
  );
}
