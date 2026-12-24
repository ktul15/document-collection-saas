import { randomBytes } from 'node:crypto';
import cookieParser from 'cookie-parser';
import { doubleCsrf } from 'csrf-csrf';
import type { CookieOptions, Request, RequestHandler, Response } from 'express';
import type { RuntimeConfig } from '../../config/environment.js';
import { HttpError } from '../../middleware/errors.js';
import { validSessionToken } from './session-token.js';
import type {
  AuthenticatedSession,
  SessionService,
} from './session-service.js';

const anonymousLifetime = 30 * 60 * 1000;
interface Context {
  auth: AuthenticatedSession | null;
  anonymous: string | null;
  binding: string;
}
export function createAuthSecurity(
  config: RuntimeConfig,
  sessions: SessionService,
) {
  const secure = config.environment === 'production';
  const prefix = secure ? '__Host-' : '';
  const names = {
    session: `${prefix}dcs_session`,
    anonymous: `${prefix}dcs_anon`,
    csrf: `${prefix}dcs_csrf`,
  };
  const options: CookieOptions = {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
  };
  const parseCookies = cookieParser(config.csrfSecret);
  const contexts = new WeakMap<Request, Context>();
  function context(req: Request) {
    const value = contexts.get(req);
    if (!value) throw new HttpError('CSRF_INVALID');
    return value;
  }
  const csrf = doubleCsrf({
    getSecret: () => config.csrfSecret,
    getSessionIdentifier: (req) => context(req).binding,
    cookieName: names.csrf,
    cookieOptions: { ...options, maxAge: anonymousLifetime },
    getCsrfTokenFromRequest: (req) => req.get('X-CSRF-Token'),
  });
  const prepare: RequestHandler = async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const seen = new Set<string>();
    for (const pair of (req.headers.cookie ?? '').split(';')) {
      const name = pair.split('=')[0]?.trim() ?? '';
      if (!Object.values(names).includes(name)) continue;
      if (seen.has(name)) throw new HttpError('CSRF_INVALID');
      seen.add(name);
    }
    // The parser does not throw on malformed encodings; token validation rejects them.
    parseCookies(req, res, (error?: unknown) => {
      if (error) throw new HttpError('CSRF_INVALID');
    });
    const cookies = req.cookies as Record<string, unknown>;
    const csrfCookie = cookies[names.csrf];
    if (
      typeof csrfCookie !== 'string' ||
      !/^[0-9a-f]{64}\.[0-9a-f]{64}$/.test(csrfCookie)
    )
      delete cookies[names.csrf];
    const signed = req.signedCookies as Record<string, unknown>;
    const token = cookies[names.session];
    const auth = validSessionToken(token)
      ? await sessions.findSession(token)
      : null;
    let anonymous: string | null = null;
    const value = signed[names.anonymous];
    if (
      typeof value === 'string' &&
      /^\d{13}\.[A-Za-z0-9_-]{43}$/.test(value)
    ) {
      const age = Date.now() - Number(value.split('.')[0]);
      if (age >= 0 && age < anonymousLifetime) anonymous = value;
    }
    if (seen.has(names.session) && !auth)
      res.clearCookie(names.session, options);
    contexts.set(req, {
      auth,
      anonymous,
      binding: auth
        ? `session:${auth.tokenHash}`
        : anonymous
          ? `anonymous:${anonymous}`
          : '',
    });
    next();
  };
  function assertOrigin(req: Request, required: boolean) {
    const origin = req.get('Origin');
    if ((required || origin !== undefined) && origin !== config.appOrigin)
      throw new HttpError('CSRF_INVALID');
    if (req.get('Sec-Fetch-Site') === 'cross-site')
      throw new HttpError('CSRF_INVALID');
  }
  const protect: RequestHandler = (req, _res, next) => {
    assertOrigin(req, true);
    if (!context(req).binding || !csrf.validateRequest(req))
      throw new HttpError('CSRF_INVALID');
    next();
  };
  const bootstrap: RequestHandler = (req, res) => {
    assertOrigin(req, false);
    const current = context(req);
    if (!current.auth && !current.anonymous) {
      current.anonymous = `${Date.now()}.${randomBytes(32).toString('base64url')}`;
      current.binding = `anonymous:${current.anonymous}`;
      res.cookie(names.anonymous, current.anonymous, {
        ...options,
        signed: true,
        maxAge: anonymousLifetime,
      });
    }
    res.json({ csrfToken: csrf.generateCsrfToken(req, res) });
  };
  function setSession(res: Response, token: string, expiresAt: Date) {
    res.cookie(names.session, token, {
      ...options,
      maxAge: Math.max(0, expiresAt.getTime() - Date.now()),
    });
    res.clearCookie(names.anonymous, options);
    res.clearCookie(names.csrf, options);
  }
  function clear(res: Response) {
    for (const name of Object.values(names)) res.clearCookie(name, options);
  }
  return { prepare, protect, bootstrap, context, setSession, clear };
}
