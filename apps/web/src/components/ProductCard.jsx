import { Link } from 'react-router';
import { discountPercent, formatRupees } from '../lib/money.js';

export function StockNote({ stock }) {
  if (stock <= 0) return <span className="stock stock-out">Out of stock</span>;
  if (stock <= 5) return <span className="stock stock-low">Only {stock} left</span>;
  return <span className="stock stock-ok">In stock</span>;
}

export function PriceLine({ pricePaise, mrpPaise }) {
  const off = discountPercent(pricePaise, mrpPaise);
  return (
    <div className="price-line">
      <span className="price">{formatRupees(pricePaise)}</span>
      {off > 0 && (
        <>
          <span className="mrp">
            <span className="visually-hidden">MRP </span>
            {formatRupees(mrpPaise)}
          </span>
          <span className="off">{off}% off</span>
        </>
      )}
    </div>
  );
}

export function ProductCard({ product }) {
  return (
    <Link to={`/products/${encodeURIComponent(product.id)}`} className="product-card">
      <div className="product-image">
        <img src={product.imageUrl} alt="" loading="lazy" />
      </div>
      <div className="product-body">
        <span className="product-brand">{product.brand}</span>
        <h3 className="product-name">{product.name}</h3>
        <PriceLine pricePaise={product.pricePaise} mrpPaise={product.mrpPaise} />
        <StockNote stock={product.stock} />
      </div>
    </Link>
  );
}
