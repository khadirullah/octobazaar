import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { EmptyState, ErrorMessage, LoadFailed, Loading } from '../components/common.jsx';
import { useAuth } from '../lib/auth.jsx';
import { useCart } from '../lib/cart.jsx';
import { FREE_SHIPPING_FROM_PAISE, formatRupees, shippingFor } from '../lib/money.js';

function unavailableReason(item) {
  // A hidden product is gone for good, whatever stock it still has.
  if (item.active === false) return 'No longer sold. Remove it to check out.';
  if (item.stock <= 0) return 'Out of stock. Remove it to check out.';
  if (item.stock < item.quantity) return `Only ${item.stock} left. Lower the quantity to check out.`;
  return 'No longer sold. Remove it to check out.';
}

function CartLine({ item, onChange, onRemove, busy }) {
  const highest = Math.max(item.quantity, Math.min(10, item.stock));
  // The menu shows the shopper's latest choice while it saves, and it stays
  // enabled. A disabled menu drops the keyboard focus, so a second arrow key
  // would do nothing.
  const [chosen, setChosen] = useState(null);

  async function choose(quantity) {
    setChosen(quantity);
    await onChange(item.productId, quantity);
    // A newer choice may have come in while this one saved. Keep showing that one.
    setChosen((latest) => (latest === quantity ? null : latest));
  }

  return (
    <li className={`cart-line${item.available ? '' : ' cart-line-unavailable'}`}>
      {/* The picture repeats the name link next to it, so keyboards and screen readers skip it. */}
      <Link
        to={`/products/${encodeURIComponent(item.productId)}`}
        className="cart-line-image"
        tabIndex={-1}
        aria-hidden="true"
      >
        <img src={item.imageUrl} alt="" />
      </Link>
      <div className="cart-line-info">
        <span className="product-brand">{item.brand}</span>
        <Link to={`/products/${encodeURIComponent(item.productId)}`} className="cart-line-name">
          {item.name}
        </Link>
        <span className="cart-line-price">{formatRupees(item.unitPricePaise)} each</span>
        {!item.available && <span className="cart-line-warning">{unavailableReason(item)}</span>}
      </div>
      <div className="cart-line-actions">
        <label>
          <span className="visually-hidden">Quantity of {item.name}</span>
          <select value={chosen ?? item.quantity} onChange={(event) => choose(Number(event.target.value))}>
            {Array.from({ length: highest }, (_, index) => index + 1).map((count) => (
              <option key={count} value={count}>
                {count}
              </option>
            ))}
          </select>
        </label>
        <strong>{formatRupees(item.lineTotalPaise)}</strong>
        <button
          type="button"
          className="link-button"
          disabled={busy}
          aria-label={`Remove ${item.name}`}
          onClick={() => onRemove(item.productId)}
        >
          Remove
        </button>
      </div>
    </li>
  );
}

export function CartPage() {
  const { user } = useAuth();
  const { cart, loaded, loadError, refresh, setQuantity, remove } = useCart();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lastSave = useRef(Promise.resolve());

  if (!user) {
    return (
      <EmptyState title="Log in to see your cart" actionTo="/login?next=/cart" actionLabel="Log in">
        <p>Your cart is saved to your account, so it is still there next time you log in.</p>
      </EmptyState>
    );
  }

  async function run(action) {
    setError('');
    setBusy(true);
    try {
      await action();
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  // Saves run one at a time, in the order the shopper made them. Two quick arrow
  // keys would otherwise race, and the older quantity could reach the cart last.
  function runInTurn(action) {
    lastSave.current = lastSave.current.then(() => run(action));
    return lastSave.current;
  }

  if (!loaded) return <Loading text="Loading your cart…" />;

  if (cart.items.length === 0) {
    // With no cart loaded, nothing says the cart is empty. It is only out of reach.
    if (loadError) return <LoadFailed title="Your cart" message={loadError} onRetry={refresh} />;
    return (
      <EmptyState title="Your cart is empty" actionTo="/" actionLabel="Start shopping">
        <p>Add something you like and it will wait here until you check out.</p>
      </EmptyState>
    );
  }

  const shipping = shippingFor(cart.subtotalPaise);
  const allAvailable = cart.items.every((item) => item.available);

  return (
    <>
      <h1>Your cart</h1>
      <ErrorMessage message={error || loadError} />
      <div className="two-column">
        <ul className="cart-lines">
          {cart.items.map((item) => (
            <CartLine
              key={item.productId}
              item={item}
              busy={busy}
              onChange={(productId, quantity) => runInTurn(() => setQuantity(productId, quantity))}
              onRemove={(productId) => runInTurn(() => remove(productId))}
            />
          ))}
        </ul>
        <aside className="summary-box">
          <h2>Price details</h2>
          <dl className="summary">
            <dt>Items ({cart.itemCount})</dt>
            <dd>{formatRupees(cart.subtotalPaise)}</dd>
            <dt>Shipping</dt>
            <dd>{shipping === 0 ? 'Free' : formatRupees(shipping)}</dd>
            <dt className="summary-total">Total</dt>
            <dd className="summary-total">{formatRupees(cart.subtotalPaise + shipping)}</dd>
          </dl>
          {shipping > 0 && (
            <p className="hint">
              Add {formatRupees(FREE_SHIPPING_FROM_PAISE - cart.subtotalPaise)} more for free shipping.
            </p>
          )}
          <button
            type="button"
            className="button button-large button-full"
            disabled={!allAvailable || busy}
            onClick={() => navigate('/checkout')}
          >
            Check out
          </button>
          {!allAvailable && <p className="hint">Fix the marked items before you check out.</p>}
        </aside>
      </div>
    </>
  );
}
