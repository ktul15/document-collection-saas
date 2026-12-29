import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { clientRequest, pageSchema } from '../../api/clients';
import { ApiError, failureMessage } from '../../api/session';
import {
  templateResponseSchema,
  templateSummarySchema,
} from '../../api/templates';
import { Button } from '../../components/Button';
import { FormField } from '../../components/FormField';
import {
  newTemplateValues,
  templateValues,
  validateTemplate,
  type TemplateDraftProps,
  type TemplateValues,
} from './template-draft';

export function TemplatesPanel({
  organizationId,
  draft,
  updateDraft,
}: { organizationId: string } & TemplateDraftProps) {
  const root = `/organizations/${organizationId}/templates`;
  const list = useQuery({
    queryKey: [
      'templates',
      organizationId,
      draft.appliedSearch,
      draft.status,
      draft.offset,
    ],
    enabled: draft.selected === null,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      pageSchema(templateSummarySchema).parse(
        await clientRequest(
          `${root}?${new URLSearchParams({ search: draft.appliedSearch, status: draft.status, limit: '20', offset: String(draft.offset) })}`,
          undefined,
          signal,
        ),
      ),
  });
  const select = (selected: string) =>
    updateDraft((current) => ({
      ...current,
      selected,
      values: selected === 'new' ? newTemplateValues() : null,
      failure: '',
      invalid: [],
      conflict: false,
      confirmArchive: false,
      message: '',
    }));
  return (
    <section className="client-management" aria-labelledby="templates-heading">
      <h2 id="templates-heading">Templates</h2>
      {draft.selected !== null ? (
        <TemplateEditor
          key={draft.selected}
          root={root}
          id={draft.selected}
          draft={draft}
          updateDraft={updateDraft}
        />
      ) : (
        <>
          {draft.message && <p role="status">{draft.message}</p>}
          <Button onClick={() => select('new')}>Create template</Button>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              updateDraft((current) => ({
                ...current,
                appliedSearch: current.search.trim(),
                offset: 0,
              }));
            }}
          >
            <FormField
              label="Search templates"
              value={draft.search}
              maxLength={160}
              onChange={(event) =>
                updateDraft((current) => ({
                  ...current,
                  search: event.target.value,
                }))
              }
            />
            <label>
              Template status{' '}
              <select
                value={draft.status}
                onChange={(event) => {
                  const status = event.target.value as typeof draft.status;
                  updateDraft((current) => ({ ...current, status, offset: 0 }));
                }}
              >
                <option value="active">Active</option>
                <option value="archived">Archived</option>
                <option value="all">All</option>
              </select>
            </label>
            <Button type="submit">Search templates</Button>
            <Button
              type="button"
              onClick={() =>
                updateDraft((current) => ({
                  ...current,
                  search: '',
                  appliedSearch: '',
                  status: 'active',
                  offset: 0,
                }))
              }
            >
              Reset template filters
            </Button>
          </form>
          {list.isFetching ? (
            <p role="status">Loading templates…</p>
          ) : list.isError ? (
            <>
              <p role="alert">
                Templates could not be loaded. {failureMessage(list.error)}
              </p>
              <Button onClick={() => void list.refetch()}>
                Retry templates
              </Button>
            </>
          ) : (
            list.data && (
              <>
                {!list.data.items.length && (
                  <p>No templates match these filters.</p>
                )}
                <ul>
                  {list.data.items.map((template) => (
                    <li key={template.id}>
                      <Button onClick={() => select(template.id)}>
                        {template.name}
                      </Button>{' '}
                      <span>
                        {template.archivedAt ? 'Archived' : 'Active'} · Revision{' '}
                        {template.revision}
                      </span>
                      {template.description && <p>{template.description}</p>}
                    </li>
                  ))}
                </ul>
                <nav aria-label="Template pages">
                  <Button
                    disabled={!draft.offset}
                    onClick={() =>
                      updateDraft((current) => ({
                        ...current,
                        offset: Math.max(0, current.offset - 20),
                      }))
                    }
                  >
                    Previous
                  </Button>
                  <span>
                    {list.data.total > draft.offset
                      ? `${draft.offset + 1}–${Math.min(draft.offset + 20, list.data.total)} of ${list.data.total}`
                      : '0 results'}
                  </span>
                  <Button
                    disabled={
                      draft.offset + 20 >= list.data.total ||
                      draft.offset + 20 > 1000000
                    }
                    onClick={() =>
                      updateDraft((current) => ({
                        ...current,
                        offset: current.offset + 20,
                      }))
                    }
                  >
                    Next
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

function TemplateEditor({
  root,
  id,
  draft,
  updateDraft,
}: { root: string; id: string } & TemplateDraftProps) {
  const lock = useRef(false);
  const notice = useRef<HTMLDivElement>(null);
  const detail = useQuery({
    queryKey: ['template', root, id],
    enabled: id !== 'new',
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const { template } = templateResponseSchema.parse(
        await clientRequest(`${root}/${id}`, undefined, signal),
      );
      if (template.id !== id) throw new ApiError();
      return template;
    },
  });
  // The revision travels with the draft. Background authority checks must never
  // attach a newer revision to unsaved old content.
  const values =
    draft.values ?? (detail.data ? templateValues(detail.data) : null);
  const setValues = (next: TemplateValues) =>
    updateDraft((current) => ({ ...current, values: next, message: '' }));
  const run = async (action: 'save' | 'archive' | 'refresh') => {
    if (lock.current || draft.pending || !values) return;
    lock.current = true;
    updateDraft((current) => ({
      ...current,
      pending: true,
      values,
      failure: '',
      invalid: [],
      message: '',
    }));
    try {
      const payload = {
        name: values.name.trim(),
        description: values.description.trim() || null,
        items: values.items.map((item) => ({
          label: item.label.trim(),
          instructions: item.instructions.trim() || null,
        })),
        ...(id !== 'new' ? { expectedRevision: values.revision } : {}),
      };
      const { template } = templateResponseSchema.parse(
        await clientRequest(
          action === 'archive'
            ? `${root}/${id}/archive`
            : id === 'new'
              ? root
              : `${root}/${id}`,
          action === 'refresh'
            ? undefined
            : action === 'archive'
              ? {}
              : payload,
          undefined,
          action === 'save' && id !== 'new' ? 'PATCH' : 'POST',
        ),
      );
      if (id !== 'new' && template.id !== id) throw new ApiError();
      // Parent updates are fenced by workspace scope and generation, including
      // completions after a refresh remounts this editor.
      updateDraft((current) => ({
        ...current,
        selected: id === 'new' ? null : current.selected,
        values: id === 'new' ? null : templateValues(template),
        conflict: false,
        confirmArchive: false,
        message:
          action === 'refresh'
            ? 'Latest template loaded. Unsaved changes discarded.'
            : action === 'archive'
              ? 'Template archived.'
              : id === 'new'
                ? 'Template created.'
                : 'Template saved.',
      }));
    } catch (error) {
      const conflict = error instanceof ApiError && error.status === 409;
      updateDraft((current) => ({
        ...current,
        conflict: current.conflict || conflict,
        failure: conflict
          ? 'This template changed, was archived, or reached its revision limit. Your changes have not been saved. Refresh deliberately to load the latest template.'
          : failureMessage(error),
        invalid: error instanceof ApiError ? error.fields : [],
      }));
      queueMicrotask(() => notice.current?.focus());
    } finally {
      lock.current = false;
      updateDraft((current) => ({ ...current, pending: false }));
    }
  };
  const errorFor = (path: string) =>
    draft.invalid.includes(path) ||
    (path.startsWith('items.') && draft.invalid.includes('items'));
  const errorText = 'Use a unique, nonempty label of at most 160 characters.';
  const moveItem = (index: number, direction: number) => {
    if (!values) return;
    const items = [...values.items];
    const [item] = items.splice(index, 1);
    items.splice(index + direction, 0, item!);
    updateDraft((current) => ({
      ...current,
      values: { ...values, items },
      invalid: [],
      message: `Item moved to position ${index + direction + 1}.`,
    }));
    queueMicrotask(() =>
      document.getElementById(`template-label-${item!.key}`)?.focus(),
    );
  };
  return (
    <>
      <Button
        disabled={draft.pending}
        onClick={() =>
          updateDraft((current) => ({
            ...current,
            selected: null,
            values: null,
            failure: '',
            invalid: [],
            conflict: false,
            confirmArchive: false,
            message: '',
          }))
        }
      >
        Back to templates
      </Button>
      {draft.message && <p role="status">{draft.message}</p>}
      {draft.failure && (
        <div role="alert" tabIndex={-1} ref={notice}>
          {draft.failure}
        </div>
      )}
      {detail.isFetching ? (
        <p role="status">Loading template…</p>
      ) : detail.isError ? (
        <>
          <p role="alert">
            Template could not be loaded. {failureMessage(detail.error)}
          </p>
          <Button onClick={() => void detail.refetch()}>Retry template</Button>
        </>
      ) : (
        values && (
          <>
            <h3>{id === 'new' ? 'Create template' : 'Template editor'}</h3>
            {id !== 'new' && (
              <p>
                {values.archivedAt
                  ? 'Archived — unavailable for new requests. Historical request snapshots remain unchanged.'
                  : `Active · Revision ${values.revision}`}
              </p>
            )}
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                if (draft.pending || values.archivedAt || draft.conflict)
                  return;
                const invalid = validateTemplate(values);
                if (invalid.length) {
                  updateDraft((current) => ({
                    ...current,
                    invalid,
                    failure:
                      'Check the highlighted template fields. Labels must be unique and nonempty; field limits apply.',
                  }));
                  queueMicrotask(() => notice.current?.focus());
                  return;
                }
                void run('save');
              }}
            >
              <fieldset disabled={draft.pending || Boolean(values.archivedAt)}>
                <FormField
                  label="Template name"
                  required
                  maxLength={160}
                  value={values.name}
                  error={
                    errorFor('name')
                      ? 'Enter a name of at most 160 characters.'
                      : undefined
                  }
                  onChange={(event) =>
                    setValues({ ...values, name: event.target.value })
                  }
                />
                <TemplateText
                  label="Template description"
                  id="template-description"
                  value={values.description}
                  invalid={errorFor('description')}
                  onChange={(description) =>
                    setValues({ ...values, description })
                  }
                />
                <p>
                  Require 1–100 documents. Labels must be unique, ignoring case
                  and surrounding spaces. All items are required.
                </p>
                {draft.invalid.includes('items') && (
                  <p role="alert">
                    Check item count, unique labels and instructions.
                  </p>
                )}
                <ol>
                  {values.items.map((item, index) => (
                    <li key={item.key}>
                      <FormField
                        id={`template-label-${item.key}`}
                        label={`Document label ${index + 1}`}
                        required
                        maxLength={160}
                        value={item.label}
                        error={
                          errorFor(`items.${index}.label`)
                            ? errorText
                            : undefined
                        }
                        onChange={(event) =>
                          setValues({
                            ...values,
                            items: values.items.map((row) =>
                              row.key === item.key
                                ? { ...row, label: event.target.value }
                                : row,
                            ),
                          })
                        }
                      />
                      <TemplateText
                        id={`template-instructions-${item.key}`}
                        label={`Item instructions ${index + 1}`}
                        value={item.instructions}
                        invalid={errorFor(`items.${index}.instructions`)}
                        onChange={(instructions) =>
                          setValues({
                            ...values,
                            items: values.items.map((row) =>
                              row.key === item.key
                                ? { ...row, instructions }
                                : row,
                            ),
                          })
                        }
                      />
                      <Button
                        type="button"
                        aria-label={`Move item ${index + 1} up`}
                        disabled={index === 0}
                        onClick={() => moveItem(index, -1)}
                      >
                        Move up
                      </Button>{' '}
                      <Button
                        type="button"
                        aria-label={`Move item ${index + 1} down`}
                        disabled={index === values.items.length - 1}
                        onClick={() => moveItem(index, 1)}
                      >
                        Move down
                      </Button>{' '}
                      <Button
                        type="button"
                        aria-label={`Remove item ${index + 1}`}
                        disabled={values.items.length === 1}
                        onClick={() => {
                          const items = values.items.filter(
                            (row) => row.key !== item.key,
                          );
                          const focusItem =
                            items[Math.min(index, items.length - 1)]!;
                          setValues({
                            ...values,
                            items,
                          });
                          updateDraft((current) => ({
                            ...current,
                            invalid: [],
                            message: 'Item removed.',
                          }));
                          queueMicrotask(() =>
                            document
                              .getElementById(`template-label-${focusItem.key}`)
                              ?.focus(),
                          );
                        }}
                      >
                        Remove
                      </Button>
                    </li>
                  ))}
                </ol>
                <Button
                  type="button"
                  disabled={values.items.length >= 100}
                  onClick={() => {
                    const key = crypto.randomUUID();
                    setValues({
                      ...values,
                      items: [
                        ...values.items,
                        { key, label: '', instructions: '' },
                      ],
                    });
                    queueMicrotask(() =>
                      document.getElementById(`template-label-${key}`)?.focus(),
                    );
                  }}
                >
                  Add document
                </Button>{' '}
                <Button type="submit" disabled={draft.conflict}>
                  {draft.pending
                    ? 'Working…'
                    : id === 'new'
                      ? 'Create template'
                      : 'Save template'}
                </Button>
              </fieldset>
            </form>
            {id === 'new' ? (
              <Button
                disabled={draft.pending}
                onClick={() =>
                  updateDraft((current) => ({
                    ...current,
                    values: newTemplateValues(),
                    conflict: false,
                    failure: '',
                    invalid: [],
                    message: '',
                  }))
                }
              >
                Reset template form
              </Button>
            ) : (
              <>
                <Button
                  disabled={draft.pending}
                  onClick={() => void run('refresh')}
                >
                  Discard changes and refresh template
                </Button>
                <p>
                  Refreshing replaces unsaved changes with the latest saved
                  definition.
                </p>
                {!values.archivedAt && (
                  <Button
                    disabled={draft.pending}
                    onClick={() =>
                      updateDraft((current) => ({
                        ...current,
                        confirmArchive: true,
                      }))
                    }
                  >
                    Archive template
                  </Button>
                )}
                {draft.confirmArchive && !values.archivedAt && (
                  <div role="group" aria-label="Confirm template archive">
                    <p>
                      Archive the saved template? It will be unavailable for
                      future requests. Existing request snapshots remain
                      unchanged. Unsaved edits will be discarded.
                    </p>
                    <Button
                      disabled={draft.pending}
                      onClick={() => void run('archive')}
                    >
                      Confirm archive
                    </Button>{' '}
                    <Button
                      disabled={draft.pending}
                      onClick={() =>
                        updateDraft((current) => ({
                          ...current,
                          confirmArchive: false,
                        }))
                      }
                    >
                      Cancel archive
                    </Button>
                  </div>
                )}
              </>
            )}
          </>
        )
      )}
    </>
  );
}

function TemplateText({
  id,
  label,
  value,
  invalid,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        value={value}
        maxLength={4000}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {invalid && (
        <p id={`${id}-error`} className="field-error">
          Use at most 4000 characters without NUL characters.
        </p>
      )}
    </div>
  );
}
