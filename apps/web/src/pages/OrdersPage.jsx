import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { EmptyState, ErrorMessage, Loading, Pagination, StatusBadge } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { formatRupees } from '../lib/money.js';
import { formatDateTime, refundStatusLabel } from '../lib/status.js';

export function OrdersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const page = Number(searchParams.get('page')) || 1;
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setResult(null);
    setError('');
    api(`/api/orders?page=${page}&pageSize=10`)
      .then(setResult)
      .catch((problem) => setError(problem.message));
  }, [page]);

  if (error) return <ErrorMessage message={error} />;
  if (!result) return <Loading text="Loading your orders…" />;
  // An old link such as /orders?page=5 can point past the last page of a
  // customer who does have orders.
  if (result.items.length === 0 && result.total > 0) {
    return (
      <EmptyState title={`There is no page ${page}`} actionTo="/orders" actionLabel="See your latest orders">
        <p>
          Your orders fill {result.totalPages} {result.totalPages === 1 ? 'page' : 'pages'}. The link may be old.
        </p>
      </EmptyState>
    );
  }
  if (result.items.length === 0) {
    return (
      <EmptyState title="No orders yet" actionTo="/" actionLabel="Start shopping">
        <p>When you place an order, it shows up here.</p>
      </EmptyState>
    );
  }

  return (
    <>
      <h1>Your orders</h1>
      <ul className="order-list">
        {result.items.map((order) => {
          const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);
          return (
            <li key={order.id}>
              <Link to={`/orders/${order.id}`} className="order-row">
                <div>
                  <strong>Order #{order.id}</strong>
                  <span className="muted"> placed {formatDateTime(order.createdAt)}</span>
                  <p className="order-row-items">
                    {order.items.map((item) => item.name).join(', ')} ({itemCount} {itemCount === 1 ? 'item' : 'items'})
                  </p>
                </div>
                <div className="order-row-side">
                  <strong>{formatRupees(order.totalPaise)}</strong>
                  <StatusBadge status={order.status} />
                  {order.refundStatus !== 'NONE' && <span className="muted">{refundStatusLabel(order.refundStatus)}</span>}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
      <Pagination
        page={result.page}
        totalPages={result.totalPages}
        onChange={(newPage) => setSearchParams({ page: String(newPage) })}
      />
    </>
  );
}
