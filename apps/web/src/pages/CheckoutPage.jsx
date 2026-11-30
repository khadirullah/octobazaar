import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { AddressForm, AddressText } from '../components/AddressForm.jsx';
import { EmptyState, ErrorMessage, Field, LoadFailed, Loading, OtpForm } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useCart } from '../lib/cart.jsx';
import { copyText } from '../lib/clipboard.js';
import { formatRupees, gstIncluded, shippingFor } from '../lib/money.js';
import { addressProblemAtPay, checkCard, formatCardNumber, hasErrors, onlyDigits } from '../lib/validation.js';

const EMPTY_CARD = { cardNumber: '', expMonth: '', expYear: '', cvv: '', nameOnCard: '' };
const CHECKING_CARD = 'Checking your card…';
const PLACING_ORDER = 'Placing your order…';

function TestCards({ onUse }) {
  const [cards, setCards] = useState([]);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    api('/api/payments/test-cards')
      .then(setCards)
      .catch((problem) => setError(problem.message));
  }, []);

  async function copy(number) {
    setError('');
    try {
      await copyText(onlyDigits(number));
      setCopied(number);
      setTimeout(() => setCopied(''), 2000);
    } catch (problem) {
      setError(problem.message);
    }
  }

  return (
    <div className="test-cards">
      <h3>Test cards</h3>
      <p className="hint">
        Use any expiry date in the future and any 3-digit CVV. Every other card number is turned away.
      </p>
      <ErrorMessage message={error} />
      {/* With no cards loaded, such as while payments is down, the error above says why. */}
      {cards.length > 0 && (
        <div className="table-scroll">
          <table className="stack-on-phone">
            <thead>
              <tr>
                <th>Card number</th>
                <th>Brand</th>
                <th>What happens</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {cards.map((card) => (
                <tr key={card.number}>
                  <td className="mono" data-label="Card number">{formatCardNumber(card.number)}</td>
                  <td data-label="Brand">{card.brand}</td>
                  <td data-label="What happens">{card.result}</td>
                  <td className="nowrap" data-label="">
                    <button
                      type="button"
                      className="link-button"
                      aria-label={`Copy card number ${formatCardNumber(card.number)}`}
                      onClick={() => copy(card.number)}
                    >
                      {copied === card.number ? 'Copied' : 'Copy'}
                    </button>{' '}
                    <button
                      type="button"
                      className="link-button"
                      aria-label={`Use card number ${formatCardNumber(card.number)}`}
                      onClick={() => onUse(card.number)}
                    >
                      Use
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CardForm({ card, onChange, errors }) {
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: 11 }, (_, index) => thisYear + index);

  function update(field, value) {
    onChange({ ...card, [field]: value });
  }

  return (
    <div className="form-grid">
      <Field label="Card number" error={errors.cardNumber}>
        <input
          className="mono"
          inputMode="numeric"
          autoComplete="off"
          value={formatCardNumber(card.cardNumber)}
          onChange={(event) => update('cardNumber', onlyDigits(event.target.value))}
          placeholder="4242 4242 4242 4242"
        />
      </Field>
      <Field label="Name on card" error={errors.nameOnCard}>
        <input value={card.nameOnCard} onChange={(event) => update('nameOnCard', event.target.value)} autoComplete="off" />
      </Field>
      <Field label="Expiry" error={errors.expiry}>
        <div className="inline-fields">
          <select aria-label="Expiry month" value={card.expMonth} onChange={(event) => update('expMonth', event.target.value)}>
            <option value="">Month</option>
            {Array.from({ length: 12 }, (_, index) => index + 1).map((month) => (
              <option key={month} value={month}>
                {String(month).padStart(2, '0')}
              </option>
            ))}
          </select>
          <select aria-label="Expiry year" value={card.expYear} onChange={(event) => update('expYear', event.target.value)}>
            <option value="">Year</option>
            {years.map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </select>
        </div>
      </Field>
      <Field label="CVV" error={errors.cvv}>
        <input
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={3}
          value={card.cvv}
          onChange={(event) => update('cvv', onlyDigits(event.target.value).slice(0, 3))}
        />
      </Field>
    </div>
  );
}

export function CheckoutPage() {
  const { user } = useAuth();
  const { cart, loaded, loadError, refresh } = useCart();
  const navigate = useNavigate();

  const [addresses, setAddresses] = useState(null);
  const [addressId, setAddressId] = useState('');
  const [addingAddress, setAddingAddress] = useState(false);
  const [card, setCard] = useState(EMPTY_CARD);
  const [cardErrors, setCardErrors] = useState({});
  // A token stays valid for one order. Keep it so a failed order can be retried
  // without typing the card again. Changing the card throws it away.
  const [payment, setPayment] = useState(null);
  const [error, setError] = useState('');
  // What the Pay button says while it works. Empty when it is free. The card is
  // checked first, and only then is the order placed, so the words follow the step.
  const [busyText, setBusyText] = useState('');
  const busy = busyText !== '';

  const loadAddresses = useCallback(async (selectId) => {
    const list = await api('/api/users/me/addresses');
    setAddresses(list);
    const pick = selectId || list.find((address) => address.isDefault)?.id || list[0]?.id || '';
    setAddressId((current) => (selectId ? selectId : current || pick));
    if (list.length === 0) setAddingAddress(true);
  }, []);

  // Without the address list the page cannot show its form, so a failed first
  // load gets its own message and a Try again button in place of the form.
  const [addressLoadError, setAddressLoadError] = useState('');
  const firstLoadAddresses = useCallback(() => {
    setAddressLoadError('');
    loadAddresses().catch((problem) => setAddressLoadError(`Your addresses could not load. ${problem.message}`));
  }, [loadAddresses]);

  useEffect(() => {
    if (!user?.emailVerified) return;
    refresh();
    firstLoadAddresses();
  }, [user, refresh, firstLoadAddresses]);

  // The bank code step is much shorter than the checkout form, but the page keeps
  // the scroll position of the form. On a phone that leaves its heading behind the
  // sticky header. Start the step at the top, before the browser draws it.
  const needsCode = payment?.status === 'OTP_REQUIRED';
  useLayoutEffect(() => {
    if (needsCode) window.scrollTo(0, 0);
  }, [needsCode]);

  if (!user) return <Navigate to="/login?next=/checkout" replace />;
  if (!user.emailVerified) return <Navigate to="/verify-email?next=/checkout" replace />;

  if (!loaded) return <Loading text="Loading your cart…" />;

  if (cart.items.length === 0) {
    if (loadError) return <LoadFailed title="Checkout" message={loadError} onRetry={refresh} />;
    return (
      <EmptyState title="Your cart is empty" actionTo="/" actionLabel="Start shopping">
        <p>Add something to your cart before you check out.</p>
      </EmptyState>
    );
  }

  function changeCard(nextCard) {
    setCard(nextCard);
    setPayment(null);
  }

  // The order page refreshes the cart once the payment has an answer. Refreshing
  // here would empty the header count, and a declined card would bring it back.
  async function placeOrder(paymentToken) {
    const order = await api('/api/orders', { method: 'POST', body: { addressId, paymentToken } });
    navigate(`/orders/${order.id}`);
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    const addressProblem = addressProblemAtPay({ addingAddress, savedCount: addresses.length, addressId });
    if (addressProblem) {
      setError(addressProblem);
      return;
    }

    // On success the page moves to the order, so the button stays busy until then.
    // Turning it back to "Pay" first would show it for a moment.
    if (payment?.status === 'ACTIVE') {
      setBusyText(PLACING_ORDER);
      try {
        await placeOrder(payment.token);
        return;
      } catch (problem) {
        setError(problem.message);
      }
      setBusyText('');
      return;
    }

    const problems = checkCard(card);
    setCardErrors(problems);
    if (hasErrors(problems)) return;

    setBusyText(CHECKING_CARD);
    let result;
    try {
      result = await api('/api/payments/tokens', {
        method: 'POST',
        body: {
          cardNumber: onlyDigits(card.cardNumber),
          expMonth: Number(card.expMonth),
          expYear: Number(card.expYear),
          cvv: card.cvv,
          nameOnCard: card.nameOnCard.trim(),
        },
      });
    } catch (problem) {
      setError(problem.message);
      setBusyText('');
      return;
    }

    if (result.status !== 'ACTIVE') {
      // The bank wants a code, and the page switches to that step.
      setPayment(result);
      setBusyText('');
      return;
    }

    // Keep the card form as it is while the order is made. Storing the card first
    // would swap the form for the short "Paying with" line, and the page would jump
    // for a moment before the order page. Keep the card only when the order fails,
    // for a retry.
    setBusyText(PLACING_ORDER);
    try {
      await placeOrder(result.token);
    } catch (problem) {
      setPayment(result);
      setError(problem.message);
      setBusyText('');
    }
  }

  if (!addresses) {
    if (addressLoadError) return <LoadFailed title="Checkout" message={addressLoadError} onRetry={firstLoadAddresses} />;
    return <Loading />;
  }

  const shipping = shippingFor(cart.subtotalPaise);
  const total = cart.subtotalPaise + shipping;
  const unavailable = cart.items.some((item) => !item.available);

  // The card asked for a bank code. Show only that step until it is done.
  if (needsCode) {
    return (
      <section className="auth-card">
        <h1>Confirm the payment</h1>
        <p>
          Your bank wants a one-time code for the {payment.cardBrand} card ending {payment.cardLast4}. You will pay{' '}
          <strong>{formatRupees(total)}</strong>.
        </p>
        <OtpForm
          sentTo={user.email}
          submitLabel={`Pay ${formatRupees(total)}`}
          busyLabel="Paying…"
          onSubmit={async (otp) => {
            const verified = await api(`/api/payments/tokens/${encodeURIComponent(payment.token)}/verify-otp`, {
              method: 'POST',
              body: { otp },
            });
            // Stay on this step until the order exists, so the checkout form does not
            // flash back. Keep the verified card only when the order fails, for a retry.
            try {
              await placeOrder(verified.token);
            } catch (problem) {
              setPayment(verified);
              setError(problem.message);
            }
          }}
          onResend={() => api(`/api/payments/tokens/${encodeURIComponent(payment.token)}/resend-otp`, { method: 'POST' })}
        />
        <button type="button" className="link-button" onClick={() => changeCard(EMPTY_CARD)}>
          Use a different card
        </button>
      </section>
    );
  }

  return (
    <>
      <h1>Checkout</h1>
      {/* The address form is a form of its own, and HTML forbids a form inside a form.
          So the page is a plain container, the payment section is the checkout form,
          and the Pay button in the summary joins that form through its form attribute. */}
      <div className="two-column">
        <div>
          <section className="panel">
            <h2>1. Delivery address</h2>
            {addresses.length > 0 && (
              <ul className="address-choices">
                {addresses.map((address) => (
                  <li key={address.id}>
                    <label className={`address-choice${addressId === address.id ? ' address-choice-active' : ''}`}>
                      <input
                        type="radio"
                        name="address"
                        value={address.id}
                        checked={addressId === address.id}
                        onChange={() => setAddressId(address.id)}
                      />
                      <div>
                        <strong>{address.label}</strong>
                        <AddressText address={address} />
                      </div>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            {addingAddress ? (
              <AddressForm
                submitLabel="Save and use this address"
                onCancel={addresses.length > 0 ? () => setAddingAddress(false) : undefined}
                onSave={async (fields) => {
                  const created = await api('/api/users/me/addresses', { method: 'POST', body: fields });
                  setAddingAddress(false);
                  setError('');
                  await loadAddresses(created.id);
                }}
              />
            ) : (
              <button type="button" className="button button-light" onClick={() => setAddingAddress(true)}>
                Add a new address
              </button>
            )}
          </section>

          <section className="panel">
            <h2>2. Payment</h2>
            <p className="alert alert-warning">
              This is a demo. No money moves. Use only the test cards below and never a real card.
            </p>
            <form id="payment-form" onSubmit={submit} noValidate>
              {payment?.status === 'ACTIVE' ? (
                <p>
                  Paying with the {payment.cardBrand} card ending {payment.cardLast4}.{' '}
                  <button type="button" className="link-button" onClick={() => changeCard(EMPTY_CARD)}>
                    Use a different card
                  </button>
                </p>
              ) : (
                <>
                  <CardForm card={card} onChange={changeCard} errors={cardErrors} />
                  <TestCards onUse={(number) => changeCard({ ...card, cardNumber: onlyDigits(number) })} />
                </>
              )}
            </form>
          </section>
        </div>

        <aside className="summary-box">
          <h2>Order summary</h2>
          <ul className="summary-items">
            {cart.items.map((item) => (
              <li key={item.productId}>
                <span>
                  {item.name} × {item.quantity}
                </span>
                <span>{formatRupees(item.lineTotalPaise)}</span>
              </li>
            ))}
          </ul>
          <dl className="summary">
            <dt>Items</dt>
            <dd>{formatRupees(cart.subtotalPaise)}</dd>
            <dt>Shipping</dt>
            <dd>{shipping === 0 ? 'Free' : formatRupees(shipping)}</dd>
            <dt className="summary-total">Total</dt>
            <dd className="summary-total">{formatRupees(total)}</dd>
          </dl>
          <p className="hint">Includes GST of {formatRupees(gstIncluded(cart.subtotalPaise))}.</p>
          <ErrorMessage message={error} />
          {unavailable && (
            <p className="alert alert-error">
              Some items are no longer available. <Link to="/cart">Fix your cart</Link> first.
            </p>
          )}
          <button
            className="button button-large button-full"
            type="submit"
            form="payment-form"
            disabled={busy || unavailable}
          >
            {busy ? busyText : `Pay ${formatRupees(total)}`}
          </button>
        </aside>
      </div>
    </>
  );
}
