import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ApiError,
  failureMessage,
  request,
  workspaceSchema,
} from '../../api/session';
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
                <div className="notice">
                  <h2>{workspace.organization.name}</h2>
                  <p>Role: {workspace.membership.role}</p>
                  <p>Timezone: {workspace.organization.timezone}</p>
                  <p>
                    {workspace.membership.role === 'CLIENT'
                      ? 'Your account is connected to this firm. Requests and uploads will be available in a later milestone.'
                      : 'Your workspace access is active. Client management, team settings and document workflows will be available in later issues.'}
                  </p>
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
