import { dashboardKey } from '../../api/dashboard';
import { useSearchParams } from 'react-router-dom';
import type { ClientRequestNavigation } from '../requests/request-draft';
import { ClientRequestOverview } from '../requests/ClientRequestOverview';
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  clientRequest,
  clientSchema,
  contactSchema,
  pageSchema,
  type Client,
} from '../../api/clients';
import { ApiError, failureMessage } from '../../api/session';
import { Button } from '../../components/Button';
import { FormField } from '../../components/FormField';
import { emptyClientDraft, type ClientDraftProps } from './client-draft';

const fields = [
  ['businessName', 'Business name', 160],
  ['referenceCode', 'Reference code', 80],
  ['contactName', 'Contact name', 120],
  ['contactEmail', 'Contact email', 320],
  ['contactPhone', 'Contact phone', 64],
  ['internalNotes', 'Internal notes', 4000],
] as const;
const size = 20;
function Pager({
  offset,
  total,
  change,
}: {
  offset: number;
  total: number;
  change: (value: number) => void;
}) {
  return (
    <nav aria-label="Pagination">
      <Button
        disabled={!offset}
        onClick={() => change(Math.max(0, offset - size))}
      >
        Previous
      </Button>
      <span>
        {total > offset
          ? `${offset + 1}–${Math.min(offset + size, total)} of ${total}`
          : '0 results'}
      </span>
      <Button
        disabled={offset + size >= total}
        onClick={() => change(offset + size)}
      >
        Next
      </Button>
    </nav>
  );
}
export function ClientsPanel({
  organizationId,
  draft: clientDraft,
  updateDraft,
  requestNavigation,
}: {
  organizationId: string;
  requestNavigation?: ClientRequestNavigation;
} & ClientDraftProps) {
  const [, setParams] = useSearchParams();
  const navigation = requestNavigation ?? {
    pending: false,
    view: (clientId: string) => setParams({ clientId }),
  };
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState('active');
  const [offset, setOffset] = useState(0);
  const selected = clientDraft.selected;
  const setSelected = (value: string | null) =>
    updateDraft(() => ({ ...emptyClientDraft(), selected: value }));
  const [saved, setSaved] = useState(false);
  const root = `/organizations/${organizationId}`;
  const list = useQuery({
    queryKey: ['clients', organizationId, search, status, offset],
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      pageSchema(clientSchema).parse(
        await clientRequest(
          `${root}/clients?${new URLSearchParams({ search, status, limit: String(size), offset: String(offset) })}`,
          undefined,
          signal,
        ),
      ),
  });
  if (selected !== null)
    return (
      <ClientEditor
        key={selected}
        root={root}
        draft={clientDraft}
        updateDraft={updateDraft}
        id={selected}
        requestNavigation={navigation}
        created={() => {
          setSaved(true);
          setSelected(null);
          void list.refetch();
        }}
        back={() => {
          setSelected(null);
          void list.refetch();
        }}
      />
    );
  return (
    <section className="client-management">
      <h2>Clients</h2>
      {saved && <p role="status">Client created.</p>}
      <Button onClick={() => setSelected('new')}>Create client</Button>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(draft.trim());
          setOffset(0);
        }}
      >
        <FormField
          label="Search clients"
          value={draft}
          maxLength={160}
          onChange={(event) => setDraft(event.target.value)}
        />
        <label>
          Status{' '}
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setOffset(0);
            }}
          >
            <option value="active">Active</option>
            <option value="archived">Archived</option>
            <option value="all">All</option>
          </select>
        </label>
        <Button type="submit">Search</Button>{' '}
        <Button
          type="button"
          onClick={() => {
            setSearch('');
            setDraft('');
            setStatus('active');
            setOffset(0);
          }}
        >
          Reset filters
        </Button>
      </form>
      {list.isFetching ? (
        <p role="status">Loading clients…</p>
      ) : list.isError ? (
        <>
          <p role="alert">
            Clients could not be loaded. {failureMessage(list.error)}
          </p>
          <Button onClick={() => void list.refetch()}>Retry clients</Button>
        </>
      ) : (
        list.data && (
          <>
            {!list.data.items.length ? (
              <p>No clients match these filters.</p>
            ) : (
              <ul>
                {list.data.items.map((client) => (
                  <li key={client.id}>
                    <Button onClick={() => setSelected(client.id)}>
                      {client.businessName}
                    </Button>{' '}
                    <span>
                      {client.archivedAt ? 'Archived' : 'Active'} ·{' '}
                      {client.referenceCode}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Pager offset={offset} total={list.data.total} change={setOffset} />
          </>
        )
      )}
    </section>
  );
}
function ClientEditor({
  root,
  id,
  back,
  created,
  draft,
  updateDraft,
  requestNavigation,
}: {
  root: string;
  id: string;
  back: () => void;
  created: () => void;
  requestNavigation: ClientRequestNavigation;
} & ClientDraftProps) {
  const [saved, setSaved] = useState(false);
  const detail = useQuery({
    queryKey: ['client', root, id],
    enabled: id !== 'new',
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const result = z
        .object({ client: clientSchema })
        .parse(await clientRequest(`${root}/clients/${id}`, undefined, signal));
      if (result.client.id !== id) throw new ApiError();
      return result.client;
    },
  });
  return (
    <section className="client-management">
      <Button disabled={draft.pending} onClick={back}>
        Back to clients
      </Button>
      {saved && <p role="status">Client saved.</p>}
      {id === 'new' ? (
        <ClientForm
          root={root}
          draft={draft}
          updateDraft={updateDraft}
          done={created}
        />
      ) : detail.isFetching ? (
        <p role="status">Loading client…</p>
      ) : detail.isError ? (
        <>
          <p role="alert">
            Client could not be loaded. {failureMessage(detail.error)}
          </p>
          <Button onClick={() => void detail.refetch()}>Retry client</Button>
        </>
      ) : (
        detail.data && (
          <>
            <ClientRequestOverview
              root={root}
              clientId={id}
              navigation={requestNavigation}
            />
            <ClientForm
              key={detail.data.updatedAt + String(detail.data.archivedAt)}
              root={root}
              client={detail.data}
              draft={draft}
              updateDraft={updateDraft}
              done={() => {
                setSaved(true);
                void detail.refetch();
              }}
            />
          </>
        )
      )}
    </section>
  );
}
function ClientForm({
  root,
  client,
  done,
  draft,
  updateDraft,
}: {
  root: string;
  client?: Client;
  done: () => void;
} & ClientDraftProps) {
  const queryClient = useQueryClient();
  const values =
    draft.values ??
    Object.fromEntries(fields.map(([key]) => [key, client?.[key] ?? '']));
  const setValues = (next: Record<string, string>) =>
    updateDraft((current) => ({ ...current, values: next }));
  const failure = draft.formFailure;
  const setFailure = (value: string) =>
    updateDraft((current) => ({ ...current, formFailure: value }));
  const invalid = draft.formInvalid;
  const setInvalid = (value: string[]) =>
    updateDraft((current) => ({ ...current, formInvalid: value }));
  const pending = draft.pending;
  const setPending = (value: boolean) =>
    updateDraft((current) => ({ ...current, pending: value }));
  const lock = useRef(false);
  const [confirm, setConfirm] = useState(false);
  const notice = useRef<HTMLDivElement>(null);
  const run = async (action: () => Promise<unknown>) => {
    if (lock.current || pending) return;
    lock.current = true;
    setPending(true);
    setFailure('');
    setInvalid([]);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: dashboardKey(root) });
      updateDraft((current) => ({ ...current, values: null }));
      done();
    } catch (error) {
      setFailure(
        error instanceof ApiError && error.status === 409
          ? 'The record changed or conflicts with existing access. Reload and try again.'
          : failureMessage(error),
      );
      if (error instanceof ApiError) setInvalid(error.fields);
      queueMicrotask(() => notice.current?.focus());
    } finally {
      lock.current = false;
      setPending(false);
    }
  };
  return (
    <>
      <h2>{client ? client.businessName : 'Create client'}</h2>
      {client && (
        <p>
          Status:{' '}
          {client.archivedAt
            ? 'Archived — contact access is disabled'
            : 'Active'}
        </p>
      )}
      {failure && (
        <div role="alert" tabIndex={-1} ref={notice}>
          {failure}
        </div>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!values.businessName?.trim()) {
            setInvalid(['businessName']);
            setFailure('Enter a business name.');
            return;
          }
          void run(async () => {
            const result = z
              .object({ client: clientSchema })
              .parse(
                await clientRequest(
                  `${root}/clients${client ? `/${client.id}` : ''}`,
                  Object.fromEntries(
                    fields.map(([key]) => [key, values[key]?.trim() || null]),
                  ),
                  undefined,
                  client ? 'PATCH' : 'POST',
                ),
              );
            if (client && result.client.id !== client.id) throw new ApiError();
          });
        }}
      >
        <fieldset disabled={pending}>
          {fields.map(([key, label, max]) =>
            key === 'internalNotes' ? (
              <div className="field" key={key}>
                <label htmlFor="internal-notes">Internal notes</label>
                <textarea
                  id="internal-notes"
                  value={values[key]}
                  maxLength={max}
                  aria-invalid={invalid.includes(key)}
                  aria-describedby={
                    invalid.includes(key) ? 'internal-notes-error' : undefined
                  }
                  onChange={(event) =>
                    setValues({ ...values, [key]: event.target.value })
                  }
                />
                {invalid.includes(key) && (
                  <p id="internal-notes-error" className="field-error">
                    Check this field.
                  </p>
                )}
              </div>
            ) : (
              <FormField
                key={key}
                label={label}
                required={key === 'businessName'}
                type={key === 'contactEmail' ? 'email' : 'text'}
                value={values[key]}
                maxLength={max}
                error={invalid.includes(key) ? 'Check this field.' : undefined}
                onChange={(event) =>
                  setValues({ ...values, [key]: event.target.value })
                }
              />
            ),
          )}
          <Button type="submit">
            {pending ? 'Saving…' : client ? 'Save client' : 'Create client'}
          </Button>
        </fieldset>
      </form>
      {client && (
        <>
          <Button disabled={pending} onClick={() => setConfirm(true)}>
            {client.archivedAt ? 'Reactivate client' : 'Archive client'}
          </Button>
          {confirm && (
            <div role="group" aria-label="Confirm client status change">
              <p>
                {client.archivedAt
                  ? 'Reactivate this client? Only still-active contacts regain access.'
                  : 'Archive this client? Contacts will lose access; existing records remain preserved.'}
              </p>
              <Button
                disabled={pending}
                onClick={() =>
                  void run(async () => {
                    z.object({ client: clientSchema }).parse(
                      await clientRequest(
                        `${root}/clients/${client.id}/${client.archivedAt ? 'reactivate' : 'archive'}`,
                        {},
                      ),
                    );
                  })
                }
              >
                Confirm {client.archivedAt ? 'reactivation' : 'archive'}
              </Button>
              <Button disabled={pending} onClick={() => setConfirm(false)}>
                Cancel
              </Button>
            </div>
          )}
          <p>
            Requests, outstanding items, due dates and recurrence overview are
            unavailable until later milestones.
          </p>
          <Contacts
            root={root}
            client={client}
            draft={draft}
            updateDraft={updateDraft}
          />
        </>
      )}
    </>
  );
}
function Contacts({
  root,
  client,
  draft,
  updateDraft,
}: { root: string; client: Client } & ClientDraftProps) {
  const [offset, setOffset] = useState(0);
  const [status, setStatus] = useState('ACTIVE');
  const email = draft.email;
  const setEmail = (value: string) =>
    updateDraft((current) => ({ ...current, email: value }));
  const emailError = draft.emailError;
  const setEmailError = (value: string) =>
    updateDraft((current) => ({ ...current, emailError: value }));
  const pending = draft.pending;
  const setPending = (value: boolean) =>
    updateDraft((current) => ({ ...current, pending: value }));
  const lock = useRef(false);
  const [confirm, setConfirm] = useState('');
  const message = draft.contactMessage;
  const setMessage = (value: string) =>
    updateDraft((current) => ({ ...current, contactMessage: value }));
  const failure = draft.contactFailure;
  const setFailure = (value: string) =>
    updateDraft((current) => ({ ...current, contactFailure: value }));
  const contacts = useQuery({
    queryKey: ['contacts', root, client.id, status, offset],
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      pageSchema(contactSchema).parse(
        await clientRequest(
          `${root}/clients/${client.id}/contacts?${new URLSearchParams({ status, limit: String(size), offset: String(offset) })}`,
          undefined,
          signal,
        ),
      ),
  });
  const run = async (action: () => Promise<unknown>, success: string) => {
    if (lock.current || pending) return;
    lock.current = true;
    setPending(true);
    setFailure('');
    setMessage('');
    setEmailError('');
    try {
      await action();
      setMessage(success);
      setConfirm('');
      await contacts.refetch();
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 422 &&
        error.fields.includes('email')
      ) {
        setEmailError(
          'Enter a valid email address, including a complete domain.',
        );
      }
      setFailure(
        error instanceof ApiError && error.status === 422
          ? 'Check the contact email and try again.'
          : error instanceof ApiError && error.status === 409
            ? 'This invitation or access conflicts with current state. Refresh and check the existing invitation before retrying.'
            : failureMessage(error),
      );
    } finally {
      lock.current = false;
      setPending(false);
    }
  };
  return (
    <section>
      <h3>Client contacts</h3>
      <label>
        Contact status{' '}
        <select
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setOffset(0);
          }}
        >
          <option value="ACTIVE">Active</option>
          <option value="REVOKED">Revoked</option>
          <option value="all">All</option>
        </select>
      </label>
      <Button
        onClick={() => {
          setStatus('ACTIVE');
          setOffset(0);
        }}
      >
        Reset contact filters
      </Button>
      {contacts.isFetching ? (
        <p role="status">Loading contacts…</p>
      ) : contacts.isError ? (
        <>
          <p role="alert">
            Contacts could not be loaded. {failureMessage(contacts.error)}
          </p>
          <Button onClick={() => void contacts.refetch()}>
            Retry contacts
          </Button>
        </>
      ) : (
        contacts.data && (
          <>
            <ul>
              {contacts.data.items.map((contact) => (
                <li key={contact.id}>
                  {contact.user.displayName} · {contact.user.email} ·{' '}
                  {contact.status}
                  {contact.status === 'ACTIVE' && (
                    <Button
                      disabled={pending}
                      onClick={() => setConfirm(contact.id)}
                    >
                      Revoke access for {contact.user.displayName}
                    </Button>
                  )}
                  {confirm === contact.id && (
                    <div role="group" aria-label="Confirm contact revocation">
                      <p>
                        Revoke {contact.user.email}’s access to this workspace?
                      </p>
                      <Button
                        disabled={pending}
                        onClick={() =>
                          void run(
                            () =>
                              clientRequest(
                                `${root}/members/${contact.id}`,
                                {},
                                undefined,
                                'DELETE',
                              ),
                            'Contact access revoked.',
                          )
                        }
                      >
                        Confirm revocation
                      </Button>
                      <Button disabled={pending} onClick={() => setConfirm('')}>
                        Cancel
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {!contacts.data.items.length && (
              <p>No contacts match this filter.</p>
            )}
            <Pager
              offset={offset}
              total={contacts.data.total}
              change={setOffset}
            />
          </>
        )
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!z.string().trim().max(320).email().safeParse(email).success) {
            setEmailError(
              'Enter a valid email address, including a complete domain.',
            );
            return;
          }
          void run(async () => {
            z.object({
              invitation: z.object({
                id: z.uuid(),
                email: z.string(),
                role: z.literal('CLIENT'),
                clientId: z.literal(client.id),
              }),
            }).parse(
              await clientRequest(`${root}/invitations`, {
                email: email.trim(),
                role: 'CLIENT',
                clientId: client.id,
              }),
            );
            setEmail('');
          }, 'Invitation queued for email delivery.');
        }}
      >
        <fieldset disabled={pending || Boolean(client.archivedAt)}>
          <FormField
            label="Invite contact email"
            type="email"
            required
            maxLength={320}
            value={email}
            error={emailError || undefined}
            onChange={(event) => setEmail(event.target.value)}
          />
          <Button type="submit">Invite contact</Button>
        </fieldset>
      </form>
      {client.archivedAt && (
        <p>Reactivate the client before inviting contacts.</p>
      )}
      {message && <p role="status">{message}</p>}
      {failure && <p role="alert">{failure}</p>}
    </section>
  );
}
