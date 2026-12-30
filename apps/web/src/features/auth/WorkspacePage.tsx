import { DashboardPanel } from '../dashboard/DashboardPanel';
import { RequestsPanel } from '../requests/RequestsPanel';
import { emptyRequestDraft } from '../requests/request-draft';
import { emptyTemplateDraft } from '../templates/template-draft';
import { TemplatesPanel } from '../templates/TemplatesPanel';
import { emptyAuditNavigation } from '../workspace/audit-navigation';
import { AuditPanel } from '../workspace/AuditPanel';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ApiError,
  failureMessage,
  request,
  workspaceSchema,
} from '../../api/session';
import { emptyClientDraft } from '../clients/client-draft';
import { ClientsPanel } from '../clients/ClientsPanel';
import { TeamPanel } from '../workspace/TeamPanel';
import { emptyTeamDraft } from '../workspace/team-draft';
import { Button } from '../../components/Button';
import { useSession } from './useSession';

export function WorkspacePage() {
  const {
    identity,
    status,
    refresh,
    logout: endSession,
    isSigningOut: signingOut,
  } = useSession();
  const [selected, setSelected] = useState('');
  const [clientState, setClientState] = useState(() => ({
    scope: '',
    generation: 0,
    draft: emptyClientDraft(),
    team: emptyTeamDraft(),
    audit: emptyAuditNavigation(),
    templates: emptyTemplateDraft(),
    requests: emptyRequestDraft(),
  }));
  const [failure, setFailure] = useState('');
  const notice = useRef<HTMLDivElement>(null);
  const target = identity?.workspaces.some(
    (entry) => entry.organization.id === selected,
  )
    ? selected
    : (identity?.workspaces[0]?.organization.id ?? '');
  const access = useQuery({
    queryKey: ['workspace', identity?.user.id, target],
    enabled: Boolean(identity && target),
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      try {
        const checked = workspaceSchema.parse(
          await request(`/organizations/${target}`, undefined, signal),
        );
        if (checked.organization.id !== target) throw new ApiError();
        return checked;
      } catch (error) {
        if (!signal.aborted) {
          setClientState((current) =>
            current.scope.startsWith(`${identity?.user.id}:${target}:`)
              ? {
                  ...current,
                  generation: current.generation + 1,
                  draft: emptyClientDraft(),
                  team: emptyTeamDraft(),
                  audit: emptyAuditNavigation(),
                  templates: emptyTemplateDraft(),
                  requests: emptyRequestDraft(),
                }
              : current,
          );
        }
        if (
          error instanceof ApiError &&
          error.status === 404 &&
          !signal.aborted
        )
          void refresh({ automatic: true });
        throw error;
      }
    },
  });
  const member = identity?.workspaces.find(
    (entry) => entry.organization.id === target,
  )?.membership;
  // Keep unsent work during validation, but discard it on account/workspace/role
  // changes, sign-out, or a failed authority check. Never retain query responses.
  const clientScope =
    status === 'loading'
      ? clientState.scope
      : status === 'ready' &&
          member &&
          member.role !== 'CLIENT' &&
          !access.isError
        ? `${identity.user.id}:${target}:${member.id}:${member.role}`
        : '';
  if (clientState.scope !== clientScope) {
    setClientState({
      scope: clientScope,
      generation: clientState.generation + 1,
      draft: emptyClientDraft(),
      team: emptyTeamDraft(),
      audit: emptyAuditNavigation(),
      templates: emptyTemplateDraft(),
      requests: emptyRequestDraft(),
    });
  }
  const workspace = access.data;
  const pending = access.isFetching;
  useEffect(() => {
    if (!identity) return;
    // Recheck idle pages too; server authorization still governs every scoped call.
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible')
        void refresh({ automatic: true });
    }, 30000);
    const expiry = window.setTimeout(
      () => {
        void refresh({ automatic: true });
      },
      Math.max(
        0,
        Math.min(
          2147483647,
          Date.parse(identity.session.expiresAt) - Date.now(),
        ),
      ),
    );
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(expiry);
    };
  }, [identity, refresh]);
  useEffect(() => {
    if (failure || access.isError) notice.current?.focus();
  }, [failure, access.isError]);
  const logout = async () => {
    setFailure('');
    try {
      await endSession();
    } catch (error) {
      setFailure(`Sign-out could not be confirmed. ${failureMessage(error)}`);
    }
  };
  return (
    <section className="narrow panel">
      <h1>Your account and workspaces</h1>
      {(failure || access.isError) && (
        <div ref={notice} role="alert" tabIndex={-1} className="error-notice">
          {failure || 'Workspace access could not be confirmed.'}
        </div>
      )}
      {status === 'loading' ? (
        <p role="status">Checking your session…</p>
      ) : status === 'error' ? (
        <>
          <p role="alert">
            Your session could not be checked. Private data is hidden.
          </p>
          <Button
            onClick={() => {
              void refresh();
            }}
          >
            Try again
          </Button>
        </>
      ) : !identity ? (
        <>
          <p>
            {signingOut ? 'Signing out…' : 'Sign in to access your workspaces.'}
          </p>
          <Link to="/login">Sign in</Link>
          {!signingOut && (
            <Button
              onClick={() => {
                void refresh();
              }}
            >
              Check session again
            </Button>
          )}
        </>
      ) : (
        <>
          <p>
            Signed in as <strong>{identity.user.displayName}</strong> (
            {identity.user.email}).
          </p>
          <Button
            disabled={signingOut}
            onClick={() => {
              void logout();
            }}
          >
            Sign out
          </Button>
          {!identity.workspaces.length ? (
            <p className="notice">
              You have no accessible workspaces. Ask your firm for an invitation
              or contact your workspace owner.
            </p>
          ) : (
            <>
              <div className="field mt-6">
                <label htmlFor="workspace">Workspace</label>
                <select
                  id="workspace"
                  value={target}
                  onChange={(event) => {
                    setSelected(event.target.value);
                  }}
                >
                  {identity.workspaces.map((entry) => (
                    <option
                      key={entry.organization.id}
                      value={entry.organization.id}
                    >
                      {entry.organization.name}
                    </option>
                  ))}
                </select>
              </div>
              {pending ? (
                <p role="status">Checking workspace access…</p>
              ) : access.isSuccess &&
                workspace &&
                workspace.organization.id === target ? (
                <div>
                  <div className="notice">
                    <h2>{workspace.organization.name}</h2>
                    <p>Role: {workspace.membership.role}</p>
                    <p>Timezone: {workspace.organization.timezone}</p>
                    <p>
                      {workspace.membership.role === 'CLIENT'
                        ? 'Your account is connected to this firm. Requests and uploads will be available in a later milestone.'
                        : 'Your workspace access is active. Manage reusable document templates below.'}
                    </p>
                  </div>
                  {workspace.membership.role !== 'CLIENT' && (
                    <>
                      <nav aria-label="Document management">
                        <a href="#dashboard-heading">Overview</a>
                        <a href="#templates-heading">Templates</a>
                        <a href="#requests-heading">Requests</a>
                      </nav>
                      <DashboardPanel
                        key={`dashboard:${clientScope}:${clientState.generation}`}
                        organizationId={target}
                        timezone={workspace.organization.timezone}
                        pending={clientState.requests.pending}
                        navigate={(filters) =>
                          setClientState((current) =>
                            current.scope === clientScope &&
                            current.generation === clientState.generation &&
                            !current.requests.pending
                              ? {
                                  ...current,
                                  requests: {
                                    ...current.requests,
                                    requestedClientId: null,
                                    requestedNavigation: filters,
                                  },
                                }
                              : current,
                          )
                        }
                      />
                      <RequestsPanel
                        key={`requests:${clientScope}:${clientState.generation}`}
                        organizationId={target}
                        timezone={workspace.organization.timezone}
                        draft={clientState.requests}
                        updateDraft={(update) =>
                          setClientState((current) =>
                            current.scope === clientScope &&
                            current.generation === clientState.generation
                              ? {
                                  ...current,
                                  requests: update(current.requests),
                                }
                              : current,
                          )
                        }
                      />
                      <TemplatesPanel
                        key={`templates:${clientScope}:${clientState.generation}`}
                        organizationId={target}
                        draft={clientState.templates}
                        updateDraft={(update) =>
                          setClientState((current) =>
                            current.scope === clientScope &&
                            current.generation === clientState.generation
                              ? {
                                  ...current,
                                  templates: update(current.templates),
                                }
                              : current,
                          )
                        }
                      />
                    </>
                  )}
                  {workspace.membership.role === 'OWNER' && (
                    <TeamPanel
                      key={`team:${clientScope}:${clientState.generation}`}
                      organizationId={target}
                      draft={clientState.team}
                      onSettingsSaved={() => refresh({ automatic: true })}
                      updateDraft={(update) =>
                        setClientState((current) =>
                          current.scope === clientScope &&
                          current.generation === clientState.generation
                            ? { ...current, team: update(current.team) }
                            : current,
                        )
                      }
                    />
                  )}
                  {workspace.membership.role === 'OWNER' && (
                    <AuditPanel
                      key={`audit:${clientScope}:${clientState.generation}`}
                      organizationId={target}
                      navigation={clientState.audit}
                      updateNavigation={(update) =>
                        setClientState((current) =>
                          current.scope === clientScope &&
                          current.generation === clientState.generation
                            ? { ...current, audit: update(current.audit) }
                            : current,
                        )
                      }
                    />
                  )}
                  {workspace.membership.role !== 'CLIENT' && (
                    <ClientsPanel
                      key={`${clientScope}:${clientState.generation}`}
                      organizationId={target}
                      draft={clientState.draft}
                      requestNavigation={{
                        pending: clientState.requests.pending,
                        view: (clientId) =>
                          setClientState((current) =>
                            current.scope === clientScope &&
                            current.generation === clientState.generation &&
                            !current.requests.pending
                              ? {
                                  ...current,
                                  requests: {
                                    ...current.requests,
                                    requestedClientId: clientId,
                                    requestedNavigation: null,
                                  },
                                }
                              : current,
                          ),
                      }}
                      updateDraft={(update) =>
                        setClientState((current) =>
                          current.scope === clientScope &&
                          current.generation === clientState.generation
                            ? { ...current, draft: update(current.draft) }
                            : current,
                        )
                      }
                    />
                  )}
                </div>
              ) : (
                <Button
                  onClick={() => {
                    void access.refetch();
                  }}
                >
                  Retry workspace access
                </Button>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
