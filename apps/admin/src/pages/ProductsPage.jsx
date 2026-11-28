import { Fragment, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ErrorMessage, Field, Loading, RowMessage, SuccessMessage, useTidyAddress } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { formatRupees, paiseToRupeesText, rupeesToPaise } from '../lib/money.js';
import { checkProductForm, hasErrors } from '../lib/validation.js';

const CATEGORIES = [
  { id: 'mobiles', name: 'Mobiles' },
  { id: 'tvs', name: 'TVs' },
  { id: 'fashion', name: 'Fashion' },
];

const EMPTY_FORM = {
  id: '',
  name: '',
  brand: '',
  category: 'mobiles',
  description: '',
  highlights: '',
  price: '',
  mrp: '',
  stock: '0',
  active: true,
};

function formFromProduct(product) {
  return {
    id: product.id,
    name: product.name,
    brand: product.brand || '',
    category: product.category,
    description: product.description || '',
    highlights: (product.highlights || []).join('\n'),
    price: paiseToRupeesText(product.pricePaise),
    mrp: paiseToRupeesText(product.mrpPaise),
    stock: String(product.stock),
    active: product.active,
  };
}

function bodyFromForm(form) {
  return {
    name: form.name.trim(),
    brand: form.brand.trim(),
    category: form.category,
    description: form.description.trim(),
    highlights: form.highlights
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
    pricePaise: rupeesToPaise(form.price),
    mrpPaise: rupeesToPaise(form.mrp),
    stock: Number(form.stock),
    active: form.active,
  };
}

function ProductForm({ product, onSaved, onCancel }) {
  const isNew = !product;
  const [form, setForm] = useState(product ? formFromProduct(product) : EMPTY_FORM);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);

  function update(field) {
    return (event) => {
      const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
      setForm({ ...form, [field]: value });
    };
  }

  async function submit(event) {
    event.preventDefault();
    setServerError('');
    const problems = checkProductForm(form, { isNew });
    setErrors(problems);
    if (hasErrors(problems)) return;

    setBusy(true);
    try {
      const saved = isNew
        ? await api('/api/catalog/admin/products', {
            method: 'POST',
            body: { id: form.id.trim(), ...bodyFromForm(form) },
          })
        : await api(`/api/catalog/admin/products/${encodeURIComponent(product.id)}`, {
            method: 'PUT',
            body: bodyFromForm(form),
          });
      onSaved(saved, isNew ? `Added ${saved.name}.` : `Saved ${saved.name}.`);
    } catch (problem) {
      setServerError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>{isNew ? 'Add a product' : `Edit ${product.name}`}</h2>
      <form onSubmit={submit} noValidate>
        <div className="form-grid">
          <Field label="Product id" error={errors.id} hint={isNew ? 'Such as MOB-1001. It cannot change later.' : undefined}>
            <input value={form.id} onChange={update('id')} disabled={!isNew} className="mono" />
          </Field>
          <Field label="Category" error={errors.category}>
            <select value={form.category} onChange={update('category')}>
              {CATEGORIES.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Name" error={errors.name}>
            <input value={form.name} onChange={update('name')} />
          </Field>
          <Field label="Brand">
            <input value={form.brand} onChange={update('brand')} />
          </Field>
          <Field label="Price in rupees" error={errors.price} hint="What the customer pays, GST included">
            <input value={form.price} onChange={update('price')} inputMode="decimal" />
          </Field>
          <Field label="MRP in rupees" error={errors.mrp}>
            <input value={form.mrp} onChange={update('mrp')} inputMode="decimal" />
          </Field>
          <Field label="Stock" error={errors.stock}>
            <input value={form.stock} onChange={update('stock')} inputMode="numeric" />
          </Field>
          <label className="checkbox-field">
            <input type="checkbox" checked={form.active} onChange={update('active')} />
            <span>Show this product in the shop</span>
          </label>
        </div>
        <Field label="Description">
          <textarea value={form.description} onChange={update('description')} rows={3} />
        </Field>
        <Field label="Highlights" hint="One per line, such as 8 GB RAM">
          <textarea value={form.highlights} onChange={update('highlights')} rows={4} />
        </Field>
        <ErrorMessage message={serverError} />
        <div className="form-actions">
          <button className="button" type="submit" disabled={busy}>
            {busy ? 'Saving…' : isNew ? 'Add product' : 'Save changes'}
          </button>
          <button className="button button-light" type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </section>
  );
}

export function ProductsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  // The catalog lists every product for a category it does not know, so the
  // page treats one as no category at all.
  const categoryInAddress = searchParams.get('category') || '';
  const category = CATEGORIES.some((item) => item.id === categoryInAddress) ? categoryInAddress : '';
  const editId = searchParams.get('edit');
  // An unknown product to edit stays in the address, because the page says
  // there is no product with that id.
  useTidyAddress({ category, edit: editId || '' });

  const [products, setProducts] = useState(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  // After adding or saving a product. The form sits at the top of the page, so
  // this message shows there too.
  const [message, setMessage] = useState('');
  // After Hide or Show, a message under that product's row, so the page stays
  // where staff are working. A failed Hide or Show shows its error there too.
  const [rowMessage, setRowMessage] = useState(null);
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async () => {
    try {
      const query = category ? `?category=${category}` : '';
      const result = await api(`/api/catalog/admin/products${query}`);
      setProducts(result.items);
      setError('');
    } catch (problem) {
      setError(problem.message);
    }
  }, [category]);

  useEffect(() => {
    load();
  }, [load]);

  function setParam(name, value) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(name, value);
    else next.delete(name);
    setSearchParams(next);
  }

  function startEdit(id) {
    setAdding(false);
    setMessage('');
    setRowMessage(null);
    setParam('edit', id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function afterSave(saved, text) {
    setRowMessage(null);
    setAdding(false);
    setParam('edit', '');
    setMessage(text);
    await load();
  }

  async function toggleActive(product) {
    setMessage('');
    setRowMessage(null);
    setBusyId(product.id);
    try {
      const saved = await api(`/api/catalog/admin/products/${encodeURIComponent(product.id)}`, {
        method: 'PUT',
        body: { active: !product.active },
      });
      setRowMessage({
        id: product.id,
        text: saved.active ? `${saved.name} is back in the shop.` : `${saved.name} is hidden from the shop.`,
      });
      await load();
    } catch (problem) {
      setRowMessage({ id: product.id, text: problem.message, tone: 'error' });
    } finally {
      setBusyId('');
    }
  }

  const editing = editId && products ? products.find((product) => product.id === editId) : null;

  return (
    <>
      <div className="page-head">
        <h1>Products</h1>
        <div className="form-actions">
          <label className="sort">
            <span>Category</span>
            <select value={category} onChange={(event) => setParam('category', event.target.value)}>
              <option value="">All</option>
              {CATEGORIES.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="button"
            onClick={() => {
              setParam('edit', '');
              setMessage('');
              setRowMessage(null);
              setAdding(true);
            }}
          >
            Add product
          </button>
        </div>
      </div>

      <SuccessMessage message={message} />
      <ErrorMessage message={error} />

      {adding && <ProductForm onSaved={afterSave} onCancel={() => setAdding(false)} />}
      {editing && (
        <ProductForm key={editing.id} product={editing} onSaved={afterSave} onCancel={() => setParam('edit', '')} />
      )}
      {editId && products && !editing && <ErrorMessage message={`No product has the id ${editId}.`} />}

      {!products && !error && <Loading text="Loading products…" />}
      {products && (
        <div className="panel table-scroll">
          <table className="stack-on-phone">
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th className="number">Price</th>
                <th className="number">MRP</th>
                <th className="number">Stock</th>
                <th>In shop</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <Fragment key={product.id}>
                  <tr className={product.active ? '' : 'row-muted'}>
                    <td className="long-text" data-label="Product">
                      <div className="product-cell">
                        <img src={product.imageUrl} alt="" />
                        <div>
                          <strong>{product.name}</strong>
                          <div className="muted small mono">{product.id}</div>
                        </div>
                      </div>
                    </td>
                    <td data-label="Category">{CATEGORIES.find((item) => item.id === product.category)?.name || product.category}</td>
                    <td className="number" data-label="Price">{formatRupees(product.pricePaise)}</td>
                    <td className="number" data-label="MRP">{formatRupees(product.mrpPaise)}</td>
                    <td className={`number${product.stock < 5 ? ' text-bad' : ''}`} data-label="Stock">{product.stock}</td>
                    <td data-label="In shop">{product.active ? 'Shown' : 'Hidden'}</td>
                    <td className="nowrap" data-label="">
                      <button type="button" className="link-button" onClick={() => startEdit(product.id)}>
                        Edit
                      </button>{' '}
                      <button
                        type="button"
                        className="link-button"
                        disabled={busyId === product.id}
                        onClick={() => toggleActive(product)}
                      >
                        {product.active ? 'Hide' : 'Show'}
                      </button>
                    </td>
                  </tr>
                  {rowMessage?.id === product.id && (
                    <RowMessage columns={7} message={rowMessage.text} tone={rowMessage.tone} />
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
          {products.length === 0 && <p className="muted">No products in this category yet.</p>}
        </div>
      )}
    </>
  );
}
