import { Fragment, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorMessage, Loading, Pagination, RowMessage, useTidyAddress } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { isPastLastPage, pageForAddress, sameSearch } from '../lib/navigation.js';
import {
  SHIPMENT_STATUS_LABELS,
  itemsSummary,
  nextShipmentAction,
  readShipmentFilters,
  shipmentStatusLabel,
  shipmentTone,
} from '../lib/shipping.js';
import { formatDateTime } from '../lib/status.js';

function ShipmentBadge({ status }) {
  return <span className={`badge badge-${shipmentTone(status)}`}>{shipmentStatusLabel(status)}</span>;
}

// The next step for one shipment. A first click opens a confirm step, because
// every move emails the customer. Shipping also asks which courier takes it.
// `onStart` runs on that first click, so the message from the last step goes away.
function ShipmentAction({ shipment, couriers, onStart, onDone }) {
  const action = nextShipmentAction(shipment.status);
  const [confirming, setConfirming] = useState(false);
  const [courier, setCourier] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!action) return <span className="muted small">Nothing to do</span>;

  async function run() {
    setError('');
    if (action.needsCourier && !courier) {
      setError('Pick a courier');
      return;
    }
    setBusy(true);
    try {
      const updated = await api(`/api/shipping/admin/shipments/${shipment.id}/${action.path}`, {
        method: 'POST',
        body: action.needsCourier ? { courier } : undefined,
      });
      setConfirming(false);
      setCourier('');
      onDone(updated);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <button
        type="button"
        className="button button-small"
        onClick={() => {
          onStart();
          setConfirming(true);
        }}
      >
        {action.label}
      </button>
    );
  }

  return (
    <div className="shipment-confirm">
      {action.needsCourier && (
        <label className="field">
          <span className="field-label">Courier</span>
          <select value={courier} onChange={(event) => setCourier(event.target.value)}>
            <option value="">Pick a courier</option>
            {couriers.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <ErrorMessage message={error} />
      <div className="form-actions">
        <button type="button" className="button button-small" disabled={busy} onClick={run}>
          {busy ? 'Working…' : `Yes, ${action.label.toLowerCase()}`}
        </button>
        <button
          type="button"
          className="button button-light button-small"
          onClick={() => {
            setConfirming(false);
            setError('');
          }}
        >
          Go back
        </button>
      </div>
    </div>
  );
}

function successText(shipment) {
  switch (shipment.status) {
    case 'SHIPPED':
      return `Order #${shipment.orderId} shipped with ${shipment.courier}, tracking number ${shipment.trackingNumber}.`;
    case 'OUT_FOR_DELIVERY':
      return `Order #${shipment.orderId} is out for delivery.`;
    case 'DELIVERED':
      return `Order #${shipment.orderId} is delivered. Its return window starts now.`;
    default:
      return `Order #${shipment.orderId} is now ${shipmentStatusLabel(shipment.status).toLowerCase()}.`;
  }
}

export function ShipmentsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { status, page } = readShipmentFilters(searchParams);
  useTidyAddress({ status, page: pageForAddress(searchParams) });

  const [result, setResult] = useState(null);
  const [couriers, setCouriers] = useState([]);
  const [error, setError] = useState('');
  // The last step's message and the shipment it is about, shown under that row.
  const [rowMessage, setRowMessage] = useState(null);
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    api('/api/shipping/admin/couriers')
      .then(setCouriers)
      .catch((problem) => setError(`Could not load the couriers. ${problem.message}`));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: '20' });
    if (status) params.set('status', status);
    let stillWanted = true;
    api(`/api/shipping/admin/shipments?${params}`)
      .then((data) => stillWanted && setResult(data))
      .catch((problem) => stillWanted && setError(problem.message));
    return () => {
      stillWanted = false;
    };
  }, [status, page, reloadCount]);

  function changeStatus(value) {
    const next = value ? { status: value } : {};
    setRowMessage(null);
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
    setRowMessage(null);
    const next = new URLSearchParams(searchParams);
    next.set('page', String(newPage));
    setSearchParams(next);
  }

  function replaceShipment(updated) {
    setResult({
      ...result,
      items: result.items.map((shipment) => (shipment.id === updated.id ? updated : shipment)),
    });
    setRowMessage({ id: updated.id, text: successText(updated) });
  }

  return (
    <>
      <div className="page-head">
        <h1>Shipments</h1>
        <div className="form-actions">
          <label className="sort">
            <span>Status</span>
            <select value={status} onChange={(event) => changeStatus(event.target.value)}>
              <option value="">All</option>
              {Object.entries(SHIPMENT_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="button button-light"
            onClick={() => {
              setRowMessage(null);
              setReloadCount(reloadCount + 1);
            }}
          >
            Refresh
          </button>
        </div>
      </div>
      <p className="muted">Oldest first, so parcels leave in the order they were paid for.</p>

      <ErrorMessage message={error} />
      {!result && !error && <Loading text="Loading shipments…" />}
      {result && (
        <div className="panel table-scroll">
          <table className="stack-on-phone">
            <thead>
              <tr>
                <th>Order</th>
                <th>Customer</th>
                <th>Items</th>
                <th>Status</th>
                <th>Next step</th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((shipment) => (
                <Fragment key={shipment.id}>
                  <tr>
                    <td className="nowrap" data-label="Order">
                      <Link to={`/orders/${shipment.orderId}`}>#{shipment.orderId}</Link>
                      <div className="muted small">{formatDateTime(shipment.createdAt)}</div>
                    </td>
                    <td className="long-text" data-label="Customer">
                      {shipment.customerName}
                      <div className="muted small">
                        {shipment.address.city}, {shipment.address.pincode}
                      </div>
                    </td>
                    <td className="long-text" data-label="Items">{itemsSummary(shipment.items)}</td>
                    <td data-label="Status">
                      <ShipmentBadge status={shipment.status} />
                      {shipment.trackingNumber && (
                        <div className="muted small">
                          {shipment.courier}
                          <br />
                          <span className="mono">{shipment.trackingNumber}</span>
                        </div>
                      )}
                    </td>
                    <td data-label="Next step">
                      <ShipmentAction
                        shipment={shipment}
                        couriers={couriers}
                        onStart={() => setRowMessage(null)}
                        onDone={replaceShipment}
                      />
                    </td>
                  </tr>
                  {rowMessage?.id === shipment.id && <RowMessage columns={5} message={rowMessage.text} />}
                </Fragment>
              ))}
            </tbody>
          </table>
          {result.items.length === 0 && !isPastLastPage(result) && (
            <p className="muted">No shipments match this filter.</p>
          )}
          <Pagination page={result.page} totalPages={result.totalPages} onChange={changePage} />
        </div>
      )}
    </>
  );
}
