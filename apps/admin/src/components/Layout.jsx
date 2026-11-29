import { startTransition, useEffect, useRef } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth.jsx';
import { AuthorCredit, DemoStrip } from './common.jsx';

const SECTIONS = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/products', label: 'Products' },
  { to: '/orders', label: 'Orders' },
  { to: '/shipments', label: 'Shipments' },
  { to: '/reviews', label: 'Reviews' },
  { to: '/invoices', label: 'Invoices' },
  { to: '/support', label: 'Support' },
  { to: '/users', label: 'Users' },
  { to: '/settings', label: 'Settings' },
];

export function Layout() {
  const { user, logOut } = useAuth();
  const navigate = useNavigate();
  const headerRef = useRef(null);

  // The header stays at the top while the page scrolls, and its height changes with
  // the screen width. Share that height with the CSS, so a message scrolled into
  // view stops below the header instead of behind it.
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return undefined;
    const share = () => document.documentElement.style.setProperty('--header-height', `${header.offsetHeight}px`);
    share();
    const watcher = new ResizeObserver(share);
    watcher.observe(header);
    return () => watcher.disconnect();
  }, []);

  // Drawn alone, the logout would leave this page with nobody logged in, and the
  // redirect to the login page draws nothing for a frame. Inside one transition,
  // React draws the logout and the login page together.
  function handleLogOut() {
    startTransition(() => {
      logOut();
      navigate('/login');
    });
  }

  return (
    <>
      <DemoStrip />
      <header className="site-header" ref={headerRef}>
        <div className="container header-row">
          <NavLink to="/" className="logo">
            Octo<span>bazaar</span> <small className="logo-tag">admin</small>
          </NavLink>
          <nav className="header-nav admin-nav" aria-label="Sections">
            {SECTIONS.map((section) => (
              <NavLink key={section.to} to={section.to} end={section.end}>
                {section.label}
              </NavLink>
            ))}
          </nav>
          <div className="admin-user">
            <span title={user.email}>{user.email}</span>
            <button type="button" className="link-button" onClick={handleLogOut}>
              Log out
            </button>
          </div>
        </div>
      </header>
      <main className="container page">
        <Outlet />
      </main>
      <footer className="site-footer">
        <div className="container">
          <AuthorCredit />
        </div>
      </footer>
    </>
  );
}
