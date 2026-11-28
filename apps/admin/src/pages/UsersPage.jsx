import { Fragment, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ErrorMessage, Loading, Pagination, RowMessage, useTidyAddress } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { isPastLastPage, pageForAddress, readPage, sameSearch } from '../lib/navigation.js';
import { formatDate } from '../lib/status.js';

function MakeAdminButton({ user, onStart, onDone }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function promote() {
    setBusy(true);
    setError('');
    try {
      const updated = await api(`/api/users/admin/users/${user.id}/make-admin`, { method: 'POST' });
      // The page puts the admin row in place of this one in the same update, so the
      // old "Make admin" link never shows again.
      setConfirming(false);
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
        className="link-button"
        onClick={() => {
          onStart();
          setConfirming(true);
        }}
      >
        Make admin
      </button>
    );
  }

  return (
    <div className="confirm-inline">
      <span>
        Give {user.name} full admin access? They can then change prices, cancel orders and refund money.
      </span>
      <ErrorMessage message={error} />
      <div className="form-actions">
        <button type="button" className="button button-danger" disabled={busy} onClick={promote}>
          {busy ? 'Working…' : 'Yes, make admin'}
        </button>
        <button type="button" className="button button-light" onClick={() => setConfirming(false)}>
          No
        </button>
      </div>
    </div>
  );
}

export function UsersPage() {
  const { user: me } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') || '';
  const page = readPage(searchParams);
  useTidyAddress({ q: query, page: pageForAddress(searchParams) });

  const [typed, setTyped] = useState(query);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  // The message about the last user made an admin, shown under that user's row,
  // as { id, text }. Only one shows at a time.
  const [rowMessage, setRowMessage] = useState(null);
  const [reloadCount, setReloadCount] = useState(0);

  // Back and Forward change the search in the address. Keep the box in step, so it
  // always shows the search the list is for.
  useEffect(() => {
    setTyped(query);
  }, [query]);

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: '20' });
    if (query) params.set('q', query);
    let stillWanted = true;
    setError('');
    api(`/api/users/admin/users?${params}`)
      .then((data) => stillWanted && setResult(data))
      .catch((problem) => stillWanted && setError(problem.message));
    return () => {
      stillWanted = false;
    };
  }, [query, page, reloadCount]);

  function search(event) {
    event.preventDefault();
    setRowMessage(null);
    const next = typed.trim() ? { q: typed.trim() } : {};
    // The same search leaves the address as it is, and the list only loads when
    // the address changes. So load it again here, and keep the rows on screen meanwhile.
    if (sameSearch(next, searchParams)) {
      setReloadCount(reloadCount + 1);
      return;
    }
    setResult(null);
    setSearchParams(next);
  }

  // Shows the user's new role in their row straight away, from the user the
  // service sent back, instead of loading the whole list again.
  function replaceUser(updated) {
    setResult({
      ...result,
      items: result.items.map((user) => (user.id === updated.id ? { ...user, ...updated } : user)),
    });
    setRowMessage({ id: updated.id, text: `${updated.name} is now an admin.` });
  }

  function changePage(newPage) {
    setRowMessage(null);
    const next = new URLSearchParams(searchParams);
    next.set('page', String(newPage));
    setSearchParams(next);
  }

  return (
    <>
      <div className="page-head">
        <h1>Users</h1>
        <form className="search search-light" role="search" onSubmit={search}>
          <input
            type="search"
            placeholder="Name, email or phone"
            aria-label="Search users"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
          <button type="submit" className="button">
            Search
          </button>
        </form>
      </div>

      <ErrorMessage message={error} />
      {!result && !error && <Loading text="Loading users…" />}
      {result && (
        <div className="panel table-scroll">
          <table className="stack-on-phone users-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Role</th>
                <th>Email verified</th>
                <th>Joined</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((user) => (
                <Fragment key={user.id}>
                  <tr>
                    <td className="long-text" data-label="Name">
                      {user.name}
                      <div className="muted small">Id {user.id}</div>
                    </td>
                    <td className="long-text" data-label="Email">{user.email}</td>
                    <td data-label="Phone">{user.phone}</td>
                    <td data-label="Role">
                      <span className={`badge ${user.role === 'admin' ? 'badge-waiting' : 'badge-neutral'}`}>{user.role}</span>
                    </td>
                    <td data-label="Email verified">{user.emailVerified ? 'Yes' : 'No'}</td>
                    <td className="nowrap" data-label="Joined">{formatDate(user.createdAt)}</td>
                    <td data-label="">
                      {user.role !== 'admin' && user.id !== me.id && (
                        <MakeAdminButton user={user} onStart={() => setRowMessage(null)} onDone={replaceUser} />
                      )}
                    </td>
                  </tr>
                  {rowMessage?.id === user.id && <RowMessage columns={7} message={rowMessage.text} />}
                </Fragment>
              ))}
            </tbody>
          </table>
          {result.items.length === 0 && !isPastLastPage(result) && <p className="muted">No users match this search.</p>}
          <Pagination page={result.page} totalPages={result.totalPages} onChange={changePage} />
        </div>
      )}
    </>
  );
}
