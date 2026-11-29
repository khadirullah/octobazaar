import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { ErrorMessage, Loading, SuccessMessage } from '../components/common.jsx';
import { PriceLine, StockNote } from '../components/ProductCard.jsx';
import { ProductRatingLink, ProductReviews } from '../components/Reviews.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useCart } from '../lib/cart.jsx';

const MAX_PER_ITEM = 10;

export function ProductPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const { quantityOf, setQuantity } = useCart();
  const navigate = useNavigate();
  const location = useLocation();

  const [product, setProduct] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [quantity, setQuantityChoice] = useState(1);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setProduct(null);
    setLoadError('');
    api(`/api/catalog/products/${encodeURIComponent(id)}`)
      .then(setProduct)
      .catch((problem) => setLoadError(problem.message));
  }, [id]);

  const inCart = quantityOf(id);
  const canAddUpTo = product ? Math.min(MAX_PER_ITEM - inCart, product.stock - inCart) : 0;

  async function addToCart() {
    setMessage('');
    setError('');
    if (!user) {
      navigate(`/login?next=${encodeURIComponent(location.pathname)}`);
      return;
    }
    setBusy(true);
    try {
      await setQuantity(id, inCart + quantity);
      setMessage(`Added to your cart. You now have ${inCart + quantity}.`);
      setQuantityChoice(1);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  if (loadError) {
    return (
      <>
        <ErrorMessage message={loadError} />
        <Link to="/">Back to all products</Link>
      </>
    );
  }
  if (!product) return <Loading text="Loading product…" />;

  const categoryName = { mobiles: 'Mobiles', tvs: 'TVs', fashion: 'Fashion' }[product.category] || product.category;

  return (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link> <span aria-hidden="true">/</span>{' '}
        <Link to={`/?category=${product.category}`}>{categoryName}</Link>
      </nav>
      <article className="product-detail">
        <div className="product-detail-image">
          <img src={product.imageUrl} alt={product.name} />
        </div>
        <div className="product-detail-info">
          <span className="product-brand">{product.brand}</span>
          <h1>{product.name}</h1>
          <ProductRatingLink productId={product.id} />
          <PriceLine pricePaise={product.pricePaise} mrpPaise={product.mrpPaise} />
          <p className="tax-note">Inclusive of all taxes</p>
          <StockNote stock={product.stock} />
          {product.description && <p className="product-description">{product.description}</p>}
          {product.highlights.length > 0 && (
            <ul className="highlights">
              {product.highlights.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}

          {product.stock > 0 && (
            <div className="buy-box">
              {canAddUpTo > 0 ? (
                <>
                  <label className="quantity-picker">
                    <span>Quantity</span>
                    <select value={quantity} onChange={(event) => setQuantityChoice(Number(event.target.value))}>
                      {Array.from({ length: canAddUpTo }, (_, index) => index + 1).map((count) => (
                        <option key={count} value={count}>
                          {count}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="button" className="button button-large" onClick={addToCart} disabled={busy}>
                    {busy ? 'Adding…' : 'Add to cart'}
                  </button>
                </>
              ) : (
                <p>You already have the most you can buy of this in your cart.</p>
              )}
              {inCart > 0 && (
                <p className="in-cart-note">
                  {inCart} in your cart. <Link to="/cart">Go to cart</Link>
                </p>
              )}
            </div>
          )}
          <SuccessMessage message={message} />
          <ErrorMessage message={error} />
          <ul className="promises">
            <li>Free shipping on orders of ₹499 or more</li>
            <li>Easy returns after delivery</li>
            <li>Cancel any time before it ships</li>
          </ul>
        </div>
      </article>
      <ProductReviews productId={product.id} />
    </>
  );
}
