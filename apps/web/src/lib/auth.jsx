import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { clearToken, readToken, saveToken, setUnauthorizedHandler } from './api.js';
import { userFromToken } from './token.js';

const AuthContext = createContext(null);

// What the browser holds when the shop opens. It is read once and kept, because
// React may call a starting value function twice. A stored token that ran out,
// such as one left overnight, is thrown away, and the login page says the
// session ended.
let startingSession = null;

function readStartingSession() {
  if (!startingSession) {
    const token = readToken();
    if (token && !userFromToken(token)) {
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
  const user = useMemo(() => userFromToken(token), [token]);
  // True when the session ended without the shopper logging out, so the login
  // page can say why it opened.
  const [sessionEnded, setSessionEnded] = useState(() => readStartingSession().ended);

  const logIn = useCallback((newToken) => {
    saveToken(newToken);
    setToken(newToken);
    setSessionEnded(false);
  }, []);

  const logOut = useCallback(() => {
    clearToken();
    setToken(null);
    setSessionEnded(false);
  }, []);

  // How many pages on screen need a login. RequireLogin counts itself in when it
  // shows and out when it goes, so ending a session knows whether the page has to
  // change to the login page.
  const pagesNeedingLogin = useRef(0);
  const countPageNeedingLogin = useCallback(() => {
    pagesNeedingLogin.current += 1;
    return () => {
      pagesNeedingLogin.current -= 1;
    };
  }, []);

  const navigate = useNavigate();

  // The token ran out, or a service refused it. Without a login, a page that
  // needs one would turn into an empty redirect for a frame, so the session ends
  // and the login page opens in one transition, which React draws together.
  // A page anyone may see, such as the home page, stays where it is, unless
  // `toLoginPage` says the shopper was doing something that needs a login.
  const endSession = useCallback((toLoginPage) => {
    clearToken();
    const here = window.location.pathname + window.location.search;
    startTransition(() => {
      setToken(null);
      setSessionEnded(true);
      const leave = toLoginPage || pagesNeedingLogin.current > 0;
      if (leave && window.location.pathname !== '/login') {
        navigate(`/login?next=${encodeURIComponent(here)}`, { replace: true });
      }
    });
  }, [navigate]);

  // A refused token means a request that needs a login just failed.
  useEffect(() => {
    setUnauthorizedHandler(() => endSession(true));
  }, [endSession]);

  // End the session the moment the token runs out, instead of on the next failed call.
  useEffect(() => {
    if (!user?.expiresAt) return undefined;
    const msLeft = user.expiresAt * 1000 - Date.now();
    const timer = setTimeout(() => endSession(false), Math.max(msLeft, 0));
    return () => clearTimeout(timer);
  }, [user, endSession]);

  const value = useMemo(
    () => ({ user, sessionEnded, logIn, logOut, countPageNeedingLogin }),
    [user, sessionEnded, logIn, logOut, countPageNeedingLogin],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
