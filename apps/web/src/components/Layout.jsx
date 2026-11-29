import { startTransition, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../lib/auth.jsx';
import { useCart } from '../lib/cart.jsx';
import { AuthorCredit, DemoStrip } from './common.jsx';

function SearchBox() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  // The search lives in the address of the home page, such as /?q=belt. Follow it
  // there, so Clear search, the logo and a shared link all leave the box showing
  // what the page shows. Other pages have no search, so the box keeps its text.
  const onHome = location.pathname === '/';
  const searchInAddress = searchParams.get('q') || '';
  const [query, setQuery] = useState(onHome ? searchInAddress : '');
  const [followedSearch, setFollowedSearch] = useState(onHome ? searchInAddress : '');
  // Set during the render instead of in an effect, so the box never shows the old
  // text for a frame.
  if (onHome && followedSearch !== searchInAddress) {
    setFollowedSearch(searchInAddress);
    setQuery(searchInAddress);
  }

  function submit(event) {
    event.preventDefault();
    const trimmed = query.trim();
    navigate(trimmed ? `/?q=${encodeURIComponent(trimmed)}` : '/');
  }

  return (
    <form className="search" role="search" onSubmit={submit}>
      <input
        type="search"
        placeholder="Search mobiles, TVs, fashion"
        aria-label="Search products"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <button type="submit" className="button">
        Search
      </button>
    </form>
  );
}

export function Layout() {
  const { user, logOut } = useAuth();
  const { cart } = useCart();
  const navigate = useNavigate();
  const headerRef = useRef(null);

  // The header stays at the top while the page scrolls, and its height changes with
  // the screen width. Share that height with the CSS, so a jump to a section such as
  // #reviews stops below the header instead of behind it.
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return undefined;
    const share = () => document.documentElement.style.setProperty('--header-height', `${header.offsetHeight}px`);
    share();
    const watcher = new ResizeObserver(share);
    watcher.observe(header);
    return () => watcher.disconnect();
  }, []);

  // Drawn alone, the logout would reach a page that needs a login first, such as
  // Orders, and it would send the shopper to the login page. Inside one transition,
  // React draws the logout and the home page together.
  function handleLogOut() {
    startTransition(() => {
      logOut();
      navigate('/');
    });
  }

  return (
    <>
      <DemoStrip />
      <header className="site-header" ref={headerRef}>
        <div className="container header-row">
          <Link to="/" className="logo">
            Octo<span>bazaar</span>
          </Link>
          <SearchBox />
          <nav className="header-nav" aria-label="Main">
            {user ? (
              <>
                <NavLink to="/orders">Orders</NavLink>
                <NavLink to="/help">Help</NavLink>
                <NavLink to="/account" className="header-greeting" title={user.email}>
                  Hi, {user.name?.split(' ')[0] || 'there'}
                </NavLink>
                <button type="button" className="link-button" onClick={handleLogOut}>
                  Log out
                </button>
              </>
            ) : (
              <>
                <NavLink to="/login">Log in</NavLink>
                <NavLink to="/register">Sign up</NavLink>
              </>
            )}
            <NavLink to="/cart" className="cart-link">
              Cart
              {cart.itemCount > 0 && <span className="cart-count">{cart.itemCount}</span>}
            </NavLink>
          </nav>
        </div>
      </header>
      {user && !user.emailVerified && (
        <div className="verify-banner">
          <div className="container">
            Your email is not verified yet, so you cannot check out.{' '}
            <Link to="/verify-email">Verify it now</Link>
          </div>
        </div>
      )}
      <main className="container page">
        <Outlet />
      </main>
      <footer className="site-footer">
        <div className="container">
          <p>Octobazaar is a demo shop for learning. Nothing is sold and no money moves.</p>
          <p>Free shipping on orders of ₹499 or more. Prices include 18% GST.</p>
          <p>
            Questions about an order? <Link to="/help">Help and support</Link>
          </p>
          <AuthorCredit />
        </div>
      </footer>
    </>
  );
}
