import { useEffect } from 'react';
import {
  Link,
  NavLink,
  Outlet,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { RegisterPage } from '../features/auth/RegisterPage';
function Layout() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = `${pathname === '/register' ? 'Create account' : pathname === '/login' ? 'Sign-in availability' : 'Document Collection'} · Document Collection`;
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
          <NavLink to="/login">Sign-in availability</NavLink>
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
            <span className="badge badge-muted">Coming in M2</span>
            <h3>Sign-in and collaboration</h3>
            <p>
              Registration signs you in. The sign-in form, workspace screens,
              invitations, and client access follow next.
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
function Login() {
  return (
    <section className="narrow panel">
      <p className="eyebrow">Coming in M2</p>
      <h1>Sign-in form coming soon.</h1>
      <p>
        Registration creates your owner account and signs you in. The sign-in
        form and workspace screens are coming later in M2.
      </p>
      <Link className="button mt-6" to="/register">
        Create an owner account
      </Link>
      <Link className="text-link block mt-6" to="/">
        Back to home
      </Link>
    </section>
  );
}
function Preview({ kind }: { kind: 'Staff' | 'Client' }) {
  return (
    <section className="preview-layout">
      <aside aria-label={`${kind} layout preview`}>
        <p className="eyebrow">Layout preview</p>
        <h2>{kind} workspace</h2>
        <p>No active workspace</p>
      </aside>
      <div className="panel">
        <span className="badge badge-muted">Not available</span>
        <h1>{kind} portal preview</h1>
        <p>
          This is a layout placeholder. It does not authenticate you or grant
          access to any organization.
        </p>
        <p>
          {kind === 'Client'
            ? 'Clients will join by invitation; public client registration is not offered.'
            : 'Team access will require sign-in and an active membership.'}
        </p>
        <p>No requests, client records, or documents are loaded.</p>
        <Link className="text-link" to="/">
          Back to home
        </Link>
      </div>
    </section>
  );
}
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="register" element={<RegisterPage />} />
        <Route path="login" element={<Login />} />
        <Route path="staff" element={<Preview kind="Staff" />} />
        <Route path="client" element={<Preview kind="Client" />} />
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
  );
}
