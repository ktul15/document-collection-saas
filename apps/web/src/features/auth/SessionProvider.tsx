import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ApiError,
  identitySchema,
  request,
  type Identity,
} from '../../api/session';

import { SessionContext, type Session } from './useSession';
export function SessionProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [status, setStatus] = useState<Session['status']>('loading');
  const generation = useRef(0);
  const loggingOut = useRef(false);
  const automaticPaused = useRef(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const clear = useCallback(() => {
    generation.current++;
    controller.current?.abort();
    client.clear();
    setIdentity(null);
    setStatus('ready');
  }, [client]);
  const refresh = useCallback(
    async (options?: { automatic: boolean }) => {
      if (loggingOut.current || (options?.automatic && automaticPaused.current))
        return null;
      if (!options?.automatic) automaticPaused.current = false;
      const current = ++generation.current;
      controller.current?.abort();
      const abort = new AbortController();
      controller.current = abort;
      client.clear();
      setIdentity(null);
      setStatus('loading');
      try {
        const next = identitySchema.parse(
          await request('/auth/me', undefined, abort.signal),
        );
        if (current !== generation.current || abort.signal.aborted) return null;
        setIdentity(next);
        setStatus('ready');
        return next;
      } catch (error) {
        if (current === generation.current && !abort.signal.aborted) {
          setStatus(
            error instanceof ApiError && error.status === 401
              ? 'ready'
              : 'error',
          );
        }
        return null;
      }
    },
    [client],
  );
  const logout = useCallback(async () => {
    if (loggingOut.current) return;
    loggingOut.current = true;
    automaticPaused.current = true;
    setIsSigningOut(true);
    clear();
    try {
      await request('/auth/logout', {});
    } finally {
      clear();
      loggingOut.current = false;
      setIsSigningOut(false);
    }
  }, [clear]);
  useEffect(() => {
    let active = true;
    // Defer the initial external read so StrictMode cleanup can cancel it.
    queueMicrotask(() => {
      if (active) void refresh({ automatic: true });
    });
    const update = () => {
      void refresh({ automatic: true });
    };
    const visible = () => {
      if (document.visibilityState === 'visible') update();
    };
    window.addEventListener('identity-invalid', update);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', visible);
    return () => {
      active = false;
      controller.current?.abort();
      window.removeEventListener('identity-invalid', update);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh]);
  return (
    <SessionContext.Provider
      value={{ identity, status, refresh, clear, logout, isSigningOut }}
    >
      {children}
    </SessionContext.Provider>
  );
}
