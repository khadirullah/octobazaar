import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { EmptyState, ErrorMessage, Loading, Pagination } from '../components/common.jsx';
import { ProductCard } from '../components/ProductCard.jsx';
import { api } from '../lib/api.js';
import { readPage } from '../lib/navigation.js';
import { summariesById } from '../lib/reviews.js';

const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'price_asc', label: 'Price, low to high' },
  { value: 'price_desc', label: 'Price, high to low' },
];

export function Home() {
  const [searchParams, setSearchParams] = useSearchParams();
  const category = searchParams.get('category') || '';
  const query = searchParams.get('q') || '';
  const sort = searchParams.get('sort') || 'newest';
  const page = readPage(searchParams);

  const [categories, setCategories] = useState([]);
  const [result, setResult] = useState(null);
  const [ratings, setRatings] = useState({});
  const [error, setError] = useState('');
  const [unknownCategory, setUnknownCategory] = useState(false);

  useEffect(() => {
    api('/api/catalog/categories')
      .then(setCategories)
      .catch((problem) => setError(problem.message));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams({ sort, page: String(page), pageSize: '12' });
    if (category) params.set('category', category);
    if (query) params.set('q', query);

    let stillWanted = true;
    setResult(null);
    setError('');
    setUnknownCategory(false);
    api(`/api/catalog/products?${params}`)
      .then((data) => stillWanted && setResult(data))
      .catch((problem) => {
        if (!stillWanted) return;
        // The only filter the catalog refuses is a category the shop does not sell,
        // such as an old or typed link to ?category=books. Its message is written for
        // developers, so the page says it in its own words.
        if (problem.status === 400 && category) setUnknownCategory(true);
        else setError(problem.message);
      });
    return () => {
      stillWanted = false;
    };
  }, [category, query, sort, page]);

  // Stars for the cards on this page, in one call. Without the reviews service
  // the cards simply show no stars.
  useEffect(() => {
    const ids = result?.items.map((product) => product.id) || [];
    if (ids.length === 0) return undefined;
    let stillWanted = true;
    api(`/api/reviews/summary?ids=${encodeURIComponent(ids.join(','))}`)
      .then((data) => stillWanted && setRatings(summariesById(data)))
      .catch(() => stillWanted && setRatings({}));
    return () => {
      stillWanted = false;
    };
  }, [result]);

  // Changing a filter starts again from page 1.
  function changeFilter(name, value) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(name, value);
    else next.delete(name);
    next.delete('page');
    setSearchParams(next);
  }

  function changePage(newPage) {
    const next = new URLSearchParams(searchParams);
    next.set('page', String(newPage));
    setSearchParams(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const totalProducts = categories.reduce((sum, item) => sum + item.productCount, 0);

  // An old link such as ?page=99 can point past the last page.
  const pastLastPage = result && result.items.length === 0 && result.total > 0;
  const firstPageParams = new URLSearchParams(searchParams);
  firstPageParams.delete('page');
  const firstPageLink = firstPageParams.toString() ? `/?${firstPageParams}` : '/';

  return (
    <>
      {!category && !query && page === 1 && (
        <section className="hero">
          <h1>Mobiles, TVs and fashion at honest prices</h1>
          <p>Free shipping on orders of ₹499 or more. Easy returns after delivery.</p>
        </section>
      )}

      <div className="tabs" role="tablist" aria-label="Categories">
        <button
          type="button"
          role="tab"
          aria-selected={!category}
          className={`tab${!category ? ' tab-active' : ''}`}
          onClick={() => changeFilter('category', '')}
        >
          All {totalProducts > 0 && <span className="tab-count">{totalProducts}</span>}
        </button>
        {categories.map((item) => (
          <button
            type="button"
            role="tab"
            key={item.id}
            aria-selected={category === item.id}
            className={`tab${category === item.id ? ' tab-active' : ''}`}
            onClick={() => changeFilter('category', item.id)}
          >
            {item.name} <span className="tab-count">{item.productCount}</span>
          </button>
        ))}
      </div>

      <div className="toolbar">
        <p className="toolbar-summary">
          {query && (
            <>
              Results for <strong>"{query}"</strong>{' '}
              <button type="button" className="link-button" onClick={() => changeFilter('q', '')}>
                Clear search
              </button>
            </>
          )}
          {!query && result && `${result.total} products`}
        </p>
        <label className="sort">
          <span>Sort by</span>
          <select value={sort} onChange={(event) => changeFilter('sort', event.target.value)}>
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <ErrorMessage message={error} />
      {!result && !error && !unknownCategory && <Loading text="Loading products…" />}
      {unknownCategory && (
        <EmptyState title="We do not sell that category" actionTo="/" actionLabel="See all products">
          <p>The link may be old. Pick one of the categories above, or see everything we sell.</p>
        </EmptyState>
      )}
      {pastLastPage && (
        <EmptyState title={`There is no page ${page}`} actionTo={firstPageLink} actionLabel="Go to the first page">
          <p>
            This list has {result.totalPages} {result.totalPages === 1 ? 'page' : 'pages'}. The link may be old.
          </p>
        </EmptyState>
      )}
      {result && result.items.length === 0 && !pastLastPage && (
        <EmptyState title="No products found">
          <p>Try another word, or look in a different category.</p>
        </EmptyState>
      )}
      {result && result.items.length > 0 && (
        <>
          <div className="product-grid">
            {result.items.map((product) => (
              <ProductCard key={product.id} product={product} rating={ratings[product.id]} />
            ))}
          </div>
          <Pagination page={result.page} totalPages={result.totalPages} onChange={changePage} />
        </>
      )}
    </>
  );
}
