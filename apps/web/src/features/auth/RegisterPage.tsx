import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  registerOwner,
  RegistrationError,
  registrationSchema,
  type RegistrationInput,
} from '../../api/registration';
import { FormField } from '../../components/FormField';
import { Button } from '../../components/Button';
import { useSession } from './useSession';

export function RegisterPage() {
  const session = useSession();
  const {
    register,
    handleSubmit,
    formState: { errors },
    setError,
    resetField,
    reset,
  } = useForm<RegistrationInput>({
    resolver: zodResolver(registrationSchema),
    defaultValues: { name: '', email: '', password: '', organizationName: '' },
  });
  const submission = useRef<RegistrationInput | null>(null);
  const locked = useRef(false);
  const notice = useRef<HTMLDivElement>(null);
  const [feedback, setFeedback] = useState<{
    message: string;
    requestId?: string | undefined;
  } | null>(null);
  const [sessionConfirmed, setSessionConfirmed] = useState(false);
  const [success, setSuccess] = useState(false);
  // No credentials are passed as mutation variables or returned as cached data.
  const mutation = useMutation({
    mutationFn: async () => {
      if (!submission.current) throw new RegistrationError(0);
      return await registerOwner(submission.current);
    },
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  });
  useEffect(() => {
    if (feedback || success) notice.current?.focus();
  }, [feedback, success]);
  const submit = async (input: RegistrationInput) => {
    if (locked.current) return;
    locked.current = true;
    setFeedback(null);
    submission.current = input;
    try {
      const createdUserId = await mutation.mutateAsync();
      const identity = await session.refresh();
      setSessionConfirmed(identity?.user.id === createdUserId);
      reset();
      setSuccess(true);
    } catch (error) {
      const failure =
        error instanceof RegistrationError ? error : new RegistrationError(0);
      const preparing = failure.phase === 'preparation';
      let message = preparing
        ? 'We could not prepare secure registration. Please try again.'
        : 'We could not create your account. Please try again later.';
      if (!preparing && failure.status === 409) {
        message =
          'That email is already registered. Sign in or use a different email.';
        setError('email', { message: 'This email is already registered.' });
      }
      if (!preparing && failure.status === 422) {
        message = 'Check the highlighted fields and try again.';
        for (const field of failure.fields)
          setError(field, { message: 'Check this value and try again.' });
        if (!failure.fields.length)
          message = 'Check all four fields and try again.';
      }
      if (failure.status === 429)
        message = `Too many attempts. ${failure.retryAfter ? `Wait ${Math.ceil(failure.retryAfter / 60)} minute(s)` : 'Wait before trying again'}.`;
      if (failure.status === 503)
        message = preparing
          ? 'Secure registration is temporarily unavailable. Please try again shortly.'
          : 'Registration is busy or unavailable. Please try again shortly.';
      if (!preparing && failure.status === 0)
        message =
          'We could not confirm registration. Check your connection. The account may have been created; retrying may report an existing email.';
      if (preparing) message += ' Your registration was not submitted.';
      setFeedback({ message, requestId: failure.requestId });
    } finally {
      submission.current = null;
      locked.current = false;
      resetField('password');
      mutation.reset();
    }
  };
  if (success)
    return (
      <section className="narrow panel">
        <div ref={notice} tabIndex={-1} role="status">
          <p className="eyebrow">Registration complete</p>
          <h1>Your workspace starts here.</h1>
          <p>Your owner account and organization were created successfully.</p>
          <div className="notice">
            <strong>
              {sessionConfirmed
                ? 'You are signed in.'
                : 'Your session could not be confirmed.'}
            </strong>
            <p>
              {sessionConfirmed
                ? 'Your session is active.'
                : 'Your account was created, but we could not verify an active session.'}{' '}
              Document requests and uploads are not available yet.
            </p>
          </div>
        </div>
        <Link
          className="button mt-6"
          to={sessionConfirmed ? '/workspace' : '/login'}
        >
          {sessionConfirmed ? 'Open workspace' : 'Sign in'}
        </Link>
      </section>
    );
  return (
    <section className="registration-grid">
      <aside>
        <p className="eyebrow">For bookkeeping teams</p>
        <h1>
          Less chasing.
          <br />
          More clarity.
        </h1>
        <p className="lead">
          Create the starting point for your firm’s document collection.
        </p>
        <ol className="steps">
          <li>
            <span>01</span>
            <div>
              <strong>Create your organization</strong>
              <p>Register an owner account and workspace.</p>
            </div>
          </li>
          <li>
            <span>02</span>
            <div>
              <strong>Open your workspace</strong>
              <p>
                Access your workspace after registration. Clients join by
                invitation.
              </p>
            </div>
          </li>
        </ol>
        <p className="hint">
          Clients join by invitation. This form is for organization owners.
        </p>
      </aside>
      <div className="panel">
        <p className="eyebrow">Owner registration</p>
        <h2>Create your account</h2>
        <p className="mb-6 text-muted">
          Registration creates your account and signs you in.
        </p>
        {feedback && (
          <div ref={notice} tabIndex={-1} role="alert" className="error-notice">
            <p>{feedback.message}</p>
            {feedback.requestId && (
              <p className="hint break-all">
                Support reference: {feedback.requestId}
              </p>
            )}
          </div>
        )}
        <form
          onSubmit={(event) => {
            void handleSubmit(submit)(event);
          }}
          noValidate
          aria-busy={mutation.isPending}
        >
          <fieldset disabled={mutation.isPending}>
            <FormField
              label="Your name"
              autoComplete="name"
              maxLength={120}
              {...register('name')}
              error={errors.name?.message}
            />
            <FormField
              label="Work email"
              type="email"
              autoComplete="email"
              maxLength={320}
              {...register('email')}
              error={errors.email?.message}
            />
            <FormField
              label="Organization name"
              autoComplete="organization"
              maxLength={160}
              {...register('organizationName')}
              error={errors.organizationName?.message}
            />
            <FormField
              label="Password"
              type="password"
              autoComplete="new-password"
              maxLength={128}
              hint="15–128 characters. Spaces are welcome and preserved."
              {...register('password')}
              error={errors.password?.message}
            />
            <Button type="submit" className="w-full">
              {mutation.isPending
                ? 'Creating account…'
                : 'Create owner account'}
            </Button>
          </fieldset>
          <p role="status" className="hint mt-3">
            {mutation.isPending
              ? 'Saving your account. Please wait.'
              : 'Automatic sign-in after registration. No documents required.'}
          </p>
        </form>
        <p className="hint mt-6">
          Already registered? <Link to="/login">Sign in</Link>
        </p>
      </div>
    </section>
  );
}
