import { Link, Navigate, Route, Routes, useLocation } from 'react-router';
import { Layout } from './components/Layout.jsx';
import { useAuth } from './lib/auth.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { InvoicesPage } from './pages/InvoicesPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { OrderDetailPage } from './pages/OrderDetailPage.jsx';
import { OrdersPage } from './pages/OrdersPage.jsx';
import { ProductsPage } from './pages/ProductsPage.jsx';
import { ReviewsPage } from './pages/ReviewsPage.jsx';
import { SettingsPage } from './pages/SettingsPage.jsx';
import { ShipmentsPage } from './pages/ShipmentsPage.jsx';
import { SupportPage } from './pages/SupportPage.jsx';
import { SupportTicketPage } from './pages/SupportTicketPage.jsx';
import { UsersPage } from './pages/UsersPage.jsx';

// Every page except login needs an admin. Anyone else goes to the login page.
function RequireAdmin() {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return <Layout />;
}

function NotFound() {
  return (
    <div className="empty-state">
      <h2>Page not found</h2>
      <Link className="button" to="/">
        Go to the dashboard
      </Link>
    </div>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="login" element={<LoginPage />} />
      <Route element={<RequireAdmin />}>
        <Route index element={<DashboardPage />} />
        <Route path="products" element={<ProductsPage />} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="orders/:id" element={<OrderDetailPage />} />
        <Route path="shipments" element={<ShipmentsPage />} />
        <Route path="reviews" element={<ReviewsPage />} />
        <Route path="invoices" element={<InvoicesPage />} />
        <Route path="support" element={<SupportPage />} />
        <Route path="support/:id" element={<SupportTicketPage />} />
        <Route path="users" element={<UsersPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
