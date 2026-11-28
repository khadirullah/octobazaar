import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorMessage, Loading, Pagination, StatusBadge, useTidyAddress } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { formatRupees } from '../lib/money.js';
import { isPastLastPage, pageForAddress, sameSearch } from '../lib/navigation.js';
import { ORDER_STATUS_LABELS, formatDateTime, readOrderFilters, refundStatusLabel } from '../lib/status.js';

export function OrdersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { status, page } = readOrderFilters(searchParams);
  useTidyAddress({ status, page: pageForAddress(searchParams) });

  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: '20' });
    if (status) params.set('status', status);
    let stillWanted = true;
    setError('');
    api(`/api/orders/admin/orders?${params}`)
      .then((data) => stillWanted && setResult(data))
      .catch((problem) => stillWanted && setError(problem.message));
    return () => {
      stillWanted = false;
    };
  }, [status, page, reloadCount]);

  function changeStatus(value) {
    const next = value ? { status: value } : {};
    // The same filter leaves the address as it is, and the list only loads when
    // the address changes. So load it again here, and keep the rows on screen meanwhile.
    if (sameSearch(next, searchParams)) {
      setReloadCount(reloadCount + 1);
      return;
    }
    setResult(null);
    setSearchParams(next);
  }

  function changePage(newPage) {
    const next = new URLSearchParams(searchParams);
    next.set('page', String(newPage));
    setSearchParams(next);
  }

  return (
    <>
      <div className="page-head">
        <h1>Orders</h1>
        <div className="form-actions">
          <label className="sort">
            <span>Status</span>
            <select value={status} onChange={(event) => changeStatus(event.target.value)}>
              <option value="">All</option>
              {Object.entries(ORDER_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="button button-light" onClick={() => setReloadCount(reloadCount + 1)}>
            Refresh
          </button>
        </div>
      </div>

      <ErrorMessage message={error} />
      {!result && !error && <Loading text="Loading orders…" />}
      {result && (
        <div className="panel table-scroll">
          <table className="stack-on-phone">
            <thead>
              <tr>
                <th>Order</th>
                <th>Placed</th>
                <th>Customer</th>
                <th className="number">Total</th>
                <th>Status</th>
                <th>Refund</th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((order) => (
                <tr key={order.id}>
                  <td data-label="Order">
                    <Link to={`/orders/${order.id}`}>#{order.id}</Link>
                  </td>
                  <td className="nowrap" data-label="Placed">{formatDateTime(order.createdAt)}</td>
                  <td className="long-text" data-label="Customer">
                    {order.customerName}
                    <div className="muted small">{order.customerEmail}</div>
                  </td>
                  <td className="number" data-label="Total">{formatRupees(order.totalPaise)}</td>
                  <td data-label="Status">
                    <StatusBadge status={order.status} />
                  </td>
                  <td data-label="Refund">{order.refundStatus === 'NONE' ? '' : refundStatusLabel(order.refundStatus)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.items.length === 0 && !isPastLastPage(result) && (
            <p className="muted">No orders match this filter.</p>
          )}
          <Pagination page={result.page} totalPages={result.totalPages} onChange={changePage} />
        </div>
      )}
    </>
  );
}
