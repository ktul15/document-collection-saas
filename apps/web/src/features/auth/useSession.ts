import { createContext, useContext } from 'react';
import type { Identity } from '../../api/session';
export type Session = {
  identity: Identity | null;
  status: 'loading' | 'ready' | 'error';
  refresh: (options?: { automatic: boolean }) => Promise<Identity | null>;
  logout: () => Promise<void>;
  isSigningOut: boolean;
  clear: () => void;
};
export const SessionContext = createContext<Session | null>(null);
export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error('Session provider is required.');
  return value;
}
