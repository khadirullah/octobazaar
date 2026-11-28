import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { clearToken, readToken, saveToken, setUnauthorizedHandler } from './api.js';
import { userFromToken } from './token.js';

const AuthContext = createContext(null);

// Only admin tokens count. A customer token, or an expired one, is thrown away.
export function adminFromToken(token) {
  const user = userFromToken(token);
  return user && user.role === 'admin' ? user : null;
}

// What the browser holds when the panel opens. It is read once and kept,
// because React may call a starting value function twice. A stored token that is no longer an admin's,
// such as one that ran out overnight, is thrown away, and the login page says
// the session ended.
let startingSession = null;

function readStartingSession() {
  if (!startingSession) {
    const token = readToken();
    if (token && !adminFromToken(token)) {
      clearToken();
      startingSession = { token: null, ended: true };
    } else {
      startingSession = { token, ended: false };
    }
  }
  return startingSession;
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => readStartingSession().token);
  const user = useMemo(() => adminFromToken(token), [token]);
  // True when the session ended without the staff member logging out, so the
  // login page can say why it opened.
  const [sessionEnded, setSessionEnded] = useState(() => readStartingSession().ended);

  // Returns false and keeps nobody logged in when the token is not an admin's.
  const logIn = useCallback((newToken) => {
    if (!adminFromToken(newToken)) {
      return false;
    }
    saveToken(newToken);
    setToken(newToken);
    setSessionEnded(false);
    return true;
  }, []);

  const logOut = useCallback(() => {
    clearToken();
    setToken(null);
    setSessionEnded(false);
  }, []);

  const navigate = useNavigate();

  // A service refused the token, or the token ran out while the page was open.
  // Without a login the page would turn into an empty redirect for a frame, so
  // end the session and open the login page in one transition, which React
  // draws together.
  const endSession = useCallback(() => {
    clearToken();
    const here = window.location.pathname + window.location.search;
    startTransition(() => {
      setToken(null);
      setSessionEnded(true);
      if (window.location.pathname !== '/login') {
        navigate(`/login?next=${encodeURIComponent(here)}`, { replace: true });
      }
    });
  }, [navigate]);

  useEffect(() => {
    setUnauthorizedHandler(endSession);
  }, [endSession]);

  useEffect(() => {
    if (!user?.expiresAt) return undefined;
    const msLeft = user.expiresAt * 1000 - Date.now();
    const timer = setTimeout(endSession, Math.max(msLeft, 0));
    return () => clearTimeout(timer);
  }, [user, endSession]);

  const value = useMemo(() => ({ user, sessionEnded, logIn, logOut }), [user, sessionEnded, logIn, logOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
