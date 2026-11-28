import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ErrorMessage, Loading, StatusBadge } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { formatRupees } from '../lib/money.js';
import { ORDER_STATUS_LABELS } from '../lib/status.js';

// Each block loads on its own, so one service being down does not blank the page.
function useLoad(path) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await api(path));
      setError('');
    } catch (problem) {
      setError(problem.message);
    }
  }, [path]);

  useEffect(() => {
    load();
  }, [load]);

  return { data, error, reload: load };
}

function StatCard({ label, value, to }) {
  const body = (
    <>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </>
  );
  return to ? (
    <Link to={to} className="stat-card">
      {body}
    </Link>
  ) : (
    <div className="stat-card">{body}</div>
  );
}

export function DashboardPage() {
  const orders = useLoad('/api/orders/admin/stats');
  const users = useLoad('/api/users/admin/stats');
  const lowStock = useLoad('/api/catalog/admin/low-stock?threshold=5');
  const shipping = useLoad('/api/shipping/admin/stats');

  function reloadAll() {
    orders.reload();
    shipping.reload();
    users.reload();
    lowStock.reload();
  }

  return (
    <>
      <div className="page-head">
        <h1>Dashboard</h1>
        <button type="button" className="button button-light" onClick={reloadAll}>
          Refresh
        </button>
      </div>

      <ErrorMessage message={orders.error && `Could not load the order numbers. ${orders.error}`} />
      <ErrorMessage message={users.error && `Could not load the customer numbers. ${users.error}`} />
      <ErrorMessage message={lowStock.error && `Could not load low stock. ${lowStock.error}`} />
      <ErrorMessage message={shipping.error && `Could not load the shipping numbers. ${shipping.error}`} />

      <div className="stat-grid">
        <StatCard label="Orders today" value={orders.data ? orders.data.ordersToday : '…'} to="/orders" />
        <StatCard
          label="Revenue today"
          value={orders.data ? formatRupees(orders.data.revenueTodayPaise) : '…'}
        />
        <StatCard
          label="Ready to ship"
          value={shipping.data ? shipping.data.readyToShip : '…'}
          to="/shipments?status=READY_TO_SHIP"
        />
        <StatCard
          label="Out for delivery"
          value={shipping.data ? shipping.data.outForDelivery : '…'}
          to="/shipments?status=OUT_FOR_DELIVERY"
        />
        <StatCard
          label="Returns to review"
          value={orders.data ? orders.data.pendingReturns : '…'}
          to="/orders?status=RETURN_REQUESTED"
        />
        <StatCard label="Customers" value={users.data ? users.data.totalCustomers : '…'} to="/users" />
        <StatCard label="New customers today" value={users.data ? users.data.newCustomersToday : '…'} />
      </div>

      <div className="two-column-even">
        <section className="panel">
          <h2>Orders by status</h2>
          {!orders.data && !orders.error && <Loading />}
          {orders.data && (
            <table>
              <tbody>
                {Object.keys(ORDER_STATUS_LABELS).map((status) => (
                  <tr key={status}>
                    <td>
                      <Link to={`/orders?status=${status}`}>
                        <StatusBadge status={status} />
                      </Link>
                    </td>
                    <td className="number">{orders.data.ordersByStatus?.[status] || 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="panel">
          <h2>Low stock</h2>
          {!lowStock.data && !lowStock.error && <Loading />}
          {lowStock.data && lowStock.data.items.length === 0 && (
            <p className="muted">Every product has {lowStock.data.threshold} or more in stock.</p>
          )}
          {lowStock.data && lowStock.data.items.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="number">Stock</th>
                </tr>
              </thead>
              <tbody>
                {lowStock.data.items.map((product) => (
                  <tr key={product.id}>
                    <td className="long-text">
                      <Link to={`/products?edit=${encodeURIComponent(product.id)}`}>{product.name}</Link>
                      <div className="muted small">{product.id}</div>
                    </td>
                    <td className={`number${product.stock === 0 ? ' text-bad' : ''}`}>{product.stock}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}
