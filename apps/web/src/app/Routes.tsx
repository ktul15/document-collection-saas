import { useEffect, useLayoutEffect } from 'react';
import {
  Link,
  NavLink,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { SessionProvider } from '../features/auth/SessionProvider';
import { AuthPage } from '../features/auth/AuthPage';
import { WorkspacePage } from '../features/auth/WorkspacePage';
import { RegisterPage } from '../features/auth/RegisterPage';
import { isTokenPath, syncLinkRoute } from '../features/auth/link-token';
function Layout() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = `${pathname === '/register' ? 'Create account' : pathname === '/login' ? 'Sign in' : 'Document Collection'} · Document Collection`;
    document.getElementById('main-content')?.focus({ preventScroll: true });
  }, [pathname]);
  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="site-header">
        <Link className="brand" to="/" aria-label="Document Collection home">
          <span className="brand-mark" aria-hidden="true">
            D
          </span>
          <span>
            Document
            <br className="sm:hidden" /> Collection
          </span>
        </Link>
        <nav aria-label="Main navigation">
          <NavLink to="/login">Sign in</NavLink>
          <NavLink to="/workspace">Workspaces</NavLink>
          <NavLink className="button button-small" to="/register">
            Create account
          </NavLink>
        </nav>
      </header>
      <main id="main-content" tabIndex={-1}>
        <Outlet />
      </main>
      <footer>
        <span>Document Collection · In development</span>
        <span>Built for firms. Designed around clients.</span>
      </footer>
    </>
  );
}
function Home() {
  return (
    <>
      <section className="hero">
        <p className="eyebrow">A clearer way to collect documents</p>
        <h1>
          Every document.
          <br />A little less back-and-forth.
        </h1>
        <p className="lead">
          A workspace for bookkeeping firms and their clients to keep document
          requests organized, from first ask to final review.
        </p>
        <div className="hero-actions">
          <Link className="button" to="/register">
            Create your organization <span aria-hidden="true">↗</span>
          </Link>
          <a className="text-link" href="#availability">
            See what’s available
          </a>
        </div>
        <p className="hint">Early development · Owner registration available</p>
      </section>
      <section id="availability" className="availability">
        <div>
          <p className="eyebrow">Built in clear steps</p>
          <h2>A foundation, with an honest roadmap.</h2>
        </div>
        <div className="availability-list">
          <article>
            <span className="badge">Available now</span>
            <h3>Owner registration</h3>
            <p>
              Create your owner account and organization using the real backend.
            </p>
          </article>
          <article>
            <span className="badge badge-muted">Available now</span>
            <h3>Sign-in and collaboration</h3>
            <p>
              Sign in, switch accessible workspaces, accept invitations, and
              recover your account when email delivery is configured.
            </p>
          </article>
          <article>
            <span className="badge badge-muted">Later milestones</span>
            <h3>Requests and document review</h3>
            <p>
              Collection workflows, uploads, and review are not available yet.
            </p>
          </article>
        </div>
      </section>
    </>
  );
}
export function AppRoutes() {
  const { pathname, hash, search } = useLocation();
  const navigate = useNavigate();
  useLayoutEffect(() => {
    syncLinkRoute(pathname, hash, search);
    if (isTokenPath(pathname) && (hash || search))
      void navigate(pathname, { replace: true });
  }, [pathname, hash, search, navigate]);
  return (
    <SessionProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="register" element={<RegisterPage />} />
          <Route path="login" element={<AuthPage key="login" mode="login" />} />
          <Route path="workspace" element={<WorkspacePage />} />
          <Route
            path="password-reset"
            element={<AuthPage key="request" mode="request" />}
          />
          <Route
            path="password-reset/confirm"
            element={<AuthPage key="confirm" mode="confirm" />}
          />
          <Route
            path="invitations/accept"
            element={<AuthPage key="invitation" mode="invitation" />}
          />
          <Route path="staff" element={<WorkspacePage />} />
          <Route path="client" element={<WorkspacePage />} />
          <Route
            path="*"
            element={
              <section className="narrow panel">
                <p className="eyebrow">404</p>
                <h1>That page isn’t here.</h1>
                <p>Check the address or return to the home page.</p>
                <Link className="button mt-6" to="/">
                  Back to home
                </Link>
              </section>
            }
          />
        </Route>
      </Routes>
    </SessionProvider>
  );
}
