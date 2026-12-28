import { useEffect, useRef, useState, type RefObject } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ApiError, failureMessage, request } from '../../api/session';
import { registrationSchema } from '../../api/registration';
import { Button } from '../../components/Button';
import { FormField } from '../../components/FormField';
import { useSession } from './useSession';
import { discardLinkToken, useLinkToken } from './link-token';

type Mode = 'login' | 'request' | 'confirm' | 'invitation';
type FormMode = Mode | 'invite-login' | 'invite-new';
const titles: Record<Mode, string> = {
  login: 'Sign in',
  request: 'Request a password reset',
  confirm: 'Choose a new password',
  invitation: 'Accept your invitation',
};
function schemaFor(mode: FormMode) {
  return z
    .object({ email: z.string(), password: z.string(), name: z.string() })
    .superRefine((value, context) => {
      const fields =
        mode === 'request'
          ? (['email'] as const)
          : mode === 'login' || mode === 'invite-login'
            ? (['email', 'password'] as const)
            : mode === 'invite-new'
              ? (['name', 'password'] as const)
              : mode === 'confirm'
                ? (['password'] as const)
                : [];
      for (const field of fields) {
        const schema =
          field === 'password' && (mode === 'login' || mode === 'invite-login')
            ? z
                .string()
                .min(1, 'Enter your password.')
                .max(128, 'Use at most 128 characters.')
            : registrationSchema.shape[field];
        const parsed = schema.safeParse(value[field]);
        if (!parsed.success)
          context.addIssue({
            code: 'custom',
            path: [field],
            message: parsed.error.issues[0]!.message,
          });
      }
    });
}
function Credentials({
  mode,
  token,
  onSuccess,
  pending,
  setPending,
  lockedRef,
  disabled,
}: {
  mode: FormMode;
  token: string;
  onSuccess: () => void;
  pending: boolean;
  setPending: (value: boolean) => void;
  lockedRef: RefObject<boolean>;
  disabled: boolean;
}) {
  const session = useSession();
  const navigate = useNavigate();
  const {
    register,
    handleSubmit,
    setError,
    resetField,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schemaFor(mode)),
    defaultValues: { email: '', password: '', name: '' },
  });
  const [failure, setFailure] = useState<{
    message: string;
    requestId?: string | undefined;
  } | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (failure) notice.current?.focus();
  }, [failure]);
  const login = mode === 'login' || mode === 'invite-login';
  const email = login || mode === 'request';
  const password = login || mode === 'confirm' || mode === 'invite-new';
  const submit = async (values: {
    email: string;
    password: string;
    name: string;
  }) => {
    if (lockedRef.current || disabled) return;
    lockedRef.current = true;
    setPending(true);
    setFailure(null);
    try {
      if (login) {
        await request('/auth/login', {
          email: values.email.trim().toLowerCase(),
          password: values.password,
        });
        const identity = await session.refresh();
        if (!identity) throw new ApiError();
        if (mode === 'login') void navigate('/workspace', { replace: true });
        else onSuccess();
      } else if (mode === 'request') {
        await request('/auth/password-reset/request', {
          email: values.email.trim().toLowerCase(),
        });
        await session.refresh();
        onSuccess();
      } else if (mode === 'confirm') {
        await request('/auth/password-reset/confirm', {
          token,
          password: values.password,
        });
        session.clear();
        onSuccess();
      } else {
        await request(
          '/invitations/accept',
          mode === 'invite-new'
            ? { token, name: values.name.trim(), password: values.password }
            : { token },
        );
        await session.refresh();
        onSuccess();
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        for (const field of error.fields) {
          if (field === 'email' || field === 'password' || field === 'name')
            setError(field, { message: 'Check this value and try again.' });
        }
      }
      setFailure({
        message: failureMessage(
          error,
          mode === 'request' || mode === 'confirm' ? 'recovery' : 'general',
        ),
        requestId: error instanceof ApiError ? error.requestId : undefined,
      });
    } finally {
      resetField('password');
      lockedRef.current = false;
      setPending(false);
    }
  };
  return (
    <>
      {failure && (
        <div ref={notice} role="alert" tabIndex={-1} className="error-notice">
          <p>{failure.message}</p>
          {failure.requestId && (
            <p className="hint break-all">
              Support reference: {failure.requestId}
            </p>
          )}
        </div>
      )}
      <form
        noValidate
        aria-busy={pending}
        onSubmit={(event) => {
          void handleSubmit(submit)(event);
        }}
      >
        <fieldset disabled={pending || disabled}>
          {mode === 'invite-new' && (
            <FormField
              label="Your name"
              autoComplete="name"
              maxLength={120}
              {...register('name')}
              error={errors.name?.message}
            />
          )}
          {email && (
            <FormField
              label="Email"
              type="email"
              autoComplete="email"
              maxLength={320}
              {...register('email')}
              error={errors.email?.message}
            />
          )}
          {password && (
            <FormField
              label={mode === 'confirm' ? 'New password' : 'Password'}
              type="password"
              autoComplete={login ? 'current-password' : 'new-password'}
              maxLength={128}
              hint={
                login
                  ? 'Enter your current password.'
                  : '15–128 characters. Spaces are preserved.'
              }
              {...register('password')}
              error={errors.password?.message}
            />
          )}
          <Button type="submit">
            {pending
              ? 'Please wait…'
              : login
                ? 'Sign in'
                : mode === 'request'
                  ? 'Send reset email'
                  : mode === 'confirm'
                    ? 'Reset password'
                    : 'Accept invitation'}
          </Button>
        </fieldset>
        <p role="status" className="hint mt-3">
          {pending ? 'Submitting securely. Please wait.' : ''}
        </p>
      </form>
    </>
  );
}
export function AuthPage({ mode }: { mode: Mode }) {
  const entry = useLinkToken();
  const [pending, setPending] = useState(false);
  const lockedRef = useRef(false);
  const { pathname, hash, search } = useLocation();
  return (
    <AuthScreen
      key={entry?.path === pathname ? entry.version : 0}
      mode={mode}
      token={entry?.path === pathname ? entry.token : ''}
      tokenVersion={entry?.path === pathname ? entry.version : 0}
      pending={pending}
      setPending={setPending}
      lockedRef={lockedRef}
      linkChanging={Boolean(hash || search)}
    />
  );
}
function AuthScreen({
  mode,
  token,
  linkChanging,
  tokenVersion,
  pending,
  setPending,
  lockedRef,
}: {
  mode: Mode;
  token: string;
  linkChanging: boolean;
  tokenVersion: number;
  pending: boolean;
  setPending: (value: boolean) => void;
  lockedRef: RefObject<boolean>;
}) {
  const session = useSession();
  const [existing, setExisting] = useState(false);
  const [done, setDone] = useState(false);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (done) notice.current?.focus();
  }, [done]);
  const linked = mode === 'invitation' || mode === 'confirm';
  const complete = () => {
    discardLinkToken(tokenVersion);
    setDone(true);
  };
  return (
    <section className="narrow panel">
      <h1>{titles[mode]}</h1>
      {done ? (
        <div role="status" ref={notice} tabIndex={-1}>
          <p>
            {mode === 'request'
              ? 'If the account is eligible, a password reset email will be sent.'
              : mode === 'confirm'
                ? 'Your password was reset. Sign in with your new password.'
                : 'Your invitation was accepted.'}
          </p>
          <Link
            className="button"
            to={mode === 'invitation' ? '/workspace' : '/login'}
          >
            {mode === 'invitation' ? 'Open workspace' : 'Sign in'}
          </Link>
        </div>
      ) : linked && !token ? (
        <div role="alert">
          <p>
            This link is missing or invalid. Links are cleared from the address
            bar for privacy; after a reload, reopen the original email link.
          </p>
          {mode === 'confirm' ? (
            <Link to="/password-reset">Request a new reset link</Link>
          ) : (
            <p>Ask your firm for a new invitation if necessary.</p>
          )}
        </div>
      ) : (
        <>
          {mode === 'invitation' && (
            <>
              {session.status === 'loading' ? (
                <p role="status">Checking your account…</p>
              ) : session.status === 'error' ? (
                <>
                  <p role="alert">Your account could not be checked.</p>
                  <Button
                    disabled={pending}
                    onClick={() => {
                      void session.refresh();
                    }}
                  >
                    Try again
                  </Button>
                </>
              ) : session.identity ? (
                <>
                  <p>
                    Signed in as {session.identity.user.email}. Accept using the
                    account invited by your firm.
                  </p>
                  <p className="hint">
                    To use a different account, sign out from your workspace and
                    reopen the invitation email.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    Existing accounts must sign in with the invited email. New
                    contacts can create their account with this invitation.
                  </p>
                </>
              )}
              {!session.identity && (
                <Button
                  disabled={
                    pending ||
                    session.status !== 'ready' ||
                    session.isSigningOut
                  }
                  onClick={() => {
                    if (!lockedRef.current) setExisting(!existing);
                  }}
                >
                  {existing
                    ? 'Create a new invited account'
                    : 'I already have an account'}
                </Button>
              )}
            </>
          )}
          <Credentials
            key={existing ? 'existing' : 'new'}
            mode={
              mode === 'invitation'
                ? session.identity
                  ? 'invitation'
                  : existing
                    ? 'invite-login'
                    : 'invite-new'
                : mode
            }
            token={token}
            pending={pending}
            setPending={setPending}
            lockedRef={lockedRef}
            disabled={
              session.isSigningOut ||
              (linked && (linkChanging || !token)) ||
              (mode === 'invitation' && session.status !== 'ready')
            }
            onSuccess={
              mode === 'invitation' && existing && !session.identity
                ? () => {}
                : complete
            }
          />
        </>
      )}
      {mode === 'login' && (
        <p className="mt-6">
          <Link to="/password-reset">Forgot your password?</Link> ·{' '}
          <Link to="/register">Create an owner account</Link>
        </p>
      )}
      {mode === 'invitation' && (
        <p className="mt-6">
          <Link to="/workspace">Your account and workspaces</Link>
        </p>
      )}
    </section>
  );
}
