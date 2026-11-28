// One place for every call to the services. Paths are always relative, such as
// /api/cart, so the app works behind any host name.

const TOKEN_KEY = 'octobazaar.token';

export function readToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function saveToken(token) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

let handleUnauthorized = () => {};

// The login state registers a function here, so a refused login token ends the
// session and opens the login page.
export function setUnauthorizedHandler(handler) {
  handleUnauthorized = handler;
}

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

// Picks the message to show. The services send {"error": "..."}, and that
// text is written for people, so it wins. The rest covers replies with no body,
// such as a proxy that cannot reach a service.
export function errorMessageFor(status, body) {
  if (body && typeof body.error === 'string' && body.error.trim()) {
    return body.error;
  }
  if (status === 401) return 'Please log in again.';
  if (status === 403) return 'You are not allowed to do that.';
  if (status === 404) return 'We could not find that.';
  if (status === 429) return 'Too many tries. Wait a minute and try again.';
  if (status >= 500) return 'The shop is having trouble right now. Try again in a minute.';
  return 'Something went wrong. Try again.';
}

export async function api(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  const token = readToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Could not reach the shop. Check your connection and try again.', 0, null);
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && token) {
      return endRefusedSession();
    }
    throw new ApiError(errorMessageFor(response.status, data), response.status, data);
  }
  return data;
}

// A service refused the login token that was sent, so the session is over.
// Every call that sends the token, including PDF downloads, ends it here.
// The login page opens in a transition, which can draw a frame or more later,
// so an error thrown here could show on the old page for that frame. The
// promise that comes back never settles, which leaves the old page as it was
// until the login page replaces it.
export function endRefusedSession() {
  handleUnauthorized();
  return new Promise(() => {});
}
