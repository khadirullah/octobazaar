import { useEffect, useLayoutEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { EmptyState } from './components/common.jsx';
import { Layout } from './components/Layout.jsx';
import { useAuth } from './lib/auth.jsx';
import { AccountPage } from './pages/AccountPage.jsx';
import { ForgotPasswordPage, LoginPage, RegisterPage, VerifyEmailPage } from './pages/AuthPages.jsx';
import { CartPage } from './pages/CartPage.jsx';
import { CheckoutPage } from './pages/CheckoutPage.jsx';
import { HelpPage, NewTicketPage, TicketPage } from './pages/HelpPages.jsx';
import { Home } from './pages/Home.jsx';
import { OrderPage } from './pages/OrderPage.jsx';
import { OrdersPage } from './pages/OrdersPage.jsx';
import { ProductPage } from './pages/ProductPage.jsx';

// Pages behind this need a logged-in shopper. Everyone else goes to the
// login page and comes back here afterwards. While it shows, it counts itself as
// a page that needs a login, so a session that ends here opens the login page.
function RequireLogin({ children }) {
  const { user, countPageNeedingLogin } = useAuth();
  const location = useLocation();
  useLayoutEffect(countPageNeedingLogin, [countPageNeedingLogin]);
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return children;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function NotFound() {
  return (
    <EmptyState title="Page not found" actionTo="/" actionLabel="Go to the shop">
      <p>The link may be old, or the page may have moved.</p>
    </EmptyState>
  );
}

export function App() {
  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="products/:id" element={<ProductPage />} />
          <Route path="cart" element={<CartPage />} />
          <Route path="login" element={<LoginPage />} />
          <Route path="register" element={<RegisterPage />} />
          <Route path="verify-email" element={<VerifyEmailPage />} />
          <Route path="forgot-password" element={<ForgotPasswordPage />} />
          <Route path="account" element={<RequireLogin><AccountPage /></RequireLogin>} />
          <Route path="checkout" element={<RequireLogin><CheckoutPage /></RequireLogin>} />
          <Route path="orders" element={<RequireLogin><OrdersPage /></RequireLogin>} />
          <Route path="orders/:id" element={<RequireLogin><OrderPage /></RequireLogin>} />
          <Route path="help" element={<RequireLogin><HelpPage /></RequireLogin>} />
          <Route path="help/new" element={<RequireLogin><NewTicketPage /></RequireLogin>} />
          <Route path="help/tickets/:id" element={<RequireLogin><TicketPage /></RequireLogin>} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </>
  );
}
