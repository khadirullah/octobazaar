import { useEffect, useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorMessage, Loading, Pagination, useTidyAddress } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { isPastLastPage, pageForAddress, sameSearch } from '../lib/navigation.js';
import { formatDateTime } from '../lib/status.js';
import {
  CATEGORY_LABELS,
  categoryLabel,
  lastMessageText,
  readFilters,
  statusTabs,
  ticketListQuery,
  ticketStatusLabel,
  ticketStatusTone,
} from '../lib/support.js';

export function TicketStatus({ status }) {
  return <span className={`badge badge-${ticketStatusTone(status)}`}>{ticketStatusLabel(status)}</span>;
}

// The support inbox. The filters live in the page address, so a filtered list
// can be shared or reloaded.
export function SupportPage() {
  const categoryId = useId();
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = readFilters(searchParams);
  useTidyAddress({ status: filters.status, category: filters.category, page: pageForAddress(searchParams) });
  const query = ticketListQuery(filters);

  const [result, setResult] = useState(null);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    let stillWanted = true;
    setError('');
    api(`/api/support/admin/tickets?${query}`)
      .then((data) => stillWanted && setResult(data))
      .catch((problem) => stillWanted && setError(problem.message));
    return () => {
      stillWanted = false;
    };
    // Watches the query it sends, not the address, so taking an ignored value
    // out of the address does not load the same list twice.
  }, [query, reloadCount]);

  // The counts on the status buttons cover every ticket, whatever the filters.
  useEffect(() => {
    let stillWanted = true;
    api('/api/support/admin/stats')
      .then((data) => stillWanted && setStats(data))
      .catch(() => stillWanted && setStats(null));
    return () => {
      stillWanted = false;
    };
  }, [reloadCount]);

  function changeFilter(name, value) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(name, value);
    else next.delete(name);
    next.delete('page');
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
        <h1>Support</h1>
        <div className="form-actions">
          <label className="sort" htmlFor={categoryId}>
            <span>Topic</span>
            <select
              id={categoryId}
              value={filters.category}
              onChange={(event) => changeFilter('category', event.target.value)}
            >
              <option value="">All topics</option>
              {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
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
      <p className="muted">
        Newest activity first. A reply from the customer moves a ticket back to "Needs a reply". Customers get an email
        for every staff reply and when a ticket is closed.
      </p>

      <div className="tabs" role="group" aria-label="Show tickets by status">
        {statusTabs(stats).map((tab) => (
          <button
            key={tab.value || 'all'}
            type="button"
            className={`tab${filters.status === tab.value ? ' tab-active' : ''}`}
            aria-pressed={filters.status === tab.value}
            onClick={() => changeFilter('status', tab.value)}
          >
            {tab.label}
            {tab.count !== null && (
              <>
                {' '}
                <span className="tab-count">{tab.count}</span>
              </>
            )}
          </button>
        ))}
      </div>

      <ErrorMessage message={error} />
      {!result && !error && <Loading text="Loading tickets…" />}
      {result && (
        <div className="panel table-scroll">
          <p className="muted small">{result.total === 1 ? '1 ticket' : `${result.total} tickets`} match.</p>
          <table className="stack-on-phone ticket-table">
            <thead>
              <tr>
                <th>Ticket</th>
                <th>Customer</th>
                <th>Order</th>
                <th>Status</th>
                <th>Last message</th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((ticket) => (
                <tr key={ticket.id}>
                  <td data-label="Ticket" className="ticket-cell">
                    <Link to={`/support/${ticket.id}`}>{ticket.subject}</Link>
                    <div className="muted small">
                      #{ticket.id}, {categoryLabel(ticket.category)}, {ticket.messageCount}{' '}
                      {ticket.messageCount === 1 ? 'message' : 'messages'}
                    </div>
                  </td>
                  <td className="long-text" data-label="Customer">
                    {ticket.customerName}
                    <div className="muted small">{ticket.customerEmail}</div>
                  </td>
                  <td data-label="Order">
                    {ticket.orderId ? (
                      <Link to={`/orders/${encodeURIComponent(ticket.orderId)}`}>Order #{ticket.orderId}</Link>
                    ) : (
                      <span className="muted">None</span>
                    )}
                  </td>
                  <td data-label="Status">
                    <TicketStatus status={ticket.status} />
                  </td>
                  <td data-label="Last message">
                    {lastMessageText(ticket)}
                    <div className="muted small">{formatDateTime(ticket.lastMessageAt)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.items.length === 0 && !isPastLastPage(result) && (
            <p className="muted">No tickets match these filters.</p>
          )}
          <Pagination page={result.page} totalPages={result.totalPages} onChange={changePage} />
        </div>
      )}
    </>
  );
}
