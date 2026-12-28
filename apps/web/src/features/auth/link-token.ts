import { useSyncExternalStore } from 'react';

type LinkToken = { path: string; token: string; version: number };
let pending: LinkToken | null = null;
let version = 0;
const listeners = new Set<() => void>();
function publish(next: LinkToken | null) {
  pending = next;
  for (const listener of listeners) listener();
}
export function captureRouteToken(path: string, hash: string) {
  const token = new URLSearchParams(hash.slice(1)).get('token') ?? '';
  publish({
    path,
    token: /^[A-Za-z0-9_-]{43}$/.test(token) ? token : '',
    version: ++version,
  });
}
export function isTokenPath(path: string) {
  return ['/invitations/accept', '/password-reset/confirm'].includes(path);
}
// Run before rendering/router startup. Later same-document links use the same store.
export function captureLinkToken() {
  const { pathname, hash, search } = window.location;
  if (!isTokenPath(pathname)) return;
  captureRouteToken(pathname, hash);
  if (hash || search)
    window.history.replaceState(window.history.state, '', pathname);
}
export function forgetLinkToken() {
  if (pending) publish(null);
}
export function discardLinkToken(submittedVersion: number) {
  if (pending?.version === submittedVersion) publish({ ...pending, token: '' });
}
export function useLinkToken() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => pending,
  );
}
export function syncLinkRoute(path: string, hash: string, search: string) {
  if (isTokenPath(path) && (hash || search)) captureRouteToken(path, hash);
  else if (pending?.path !== path) forgetLinkToken();
}
