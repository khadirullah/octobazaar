import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { DemoStrip, ErrorMessage, Field, OtpForm } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { safeNextPath } from '../lib/navigation.js';

const NOT_STAFF = 'This account is not a staff account. Customers log in on the shop.';

export function LoginPage() {
  const { user, sessionEnded, logIn } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = safeNextPath(searchParams.get('next'));

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsOtp, setNeedsOtp] = useState(false);

  // After the right code, the login lands before the move to the next page,
  // because the router makes that move a lower priority update. Keep the code
  // form on screen until then. A <Navigate> draws nothing, so it would leave the
  // page blank for a frame.
  if (user && !needsOtp) return <Navigate to={next} replace />;

  function sendLogin() {
    return api('/api/users/login', { method: 'POST', body: { email: email.trim(), password } });
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Enter your email and password');
      return;
    }
    setBusy(true);
    try {
      const result = await sendLogin();
      // Admins always get a second step. A token straight away means a customer.
      if (result.otpRequired) {
        setNeedsOtp(true);
      } else {
        setError(NOT_STAFF);
      }
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DemoStrip />
      <main className="container page">
        <section className="auth-card">
          <p className="login-brand">
            Octo<span>bazaar</span> admin
          </p>
          {needsOtp ? (
            <>
              <h1>Enter your login code</h1>
              <OtpForm
                sentTo={email.trim()}
                submitLabel="Log in"
                onSubmit={async (otp) => {
                  const result = await api('/api/users/login/verify-otp', {
                    method: 'POST',
                    body: { email: email.trim(), otp },
                  });
                  if (!logIn(result.token)) {
                    throw new Error(NOT_STAFF);
                  }
                  navigate(next, { replace: true });
                }}
                onResend={sendLogin}
              />
              <button type="button" className="link-button" onClick={() => setNeedsOtp(false)}>
                Use a different account
              </button>
            </>
          ) : (
            <>
              <h1>Staff log in</h1>
              {sessionEnded && (
                <p className="alert alert-info" role="status">
                  Your session ended. Log in again to carry on.
                </p>
              )}
              <form onSubmit={submit} noValidate>
                <Field label="Email">
                  <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" autoFocus />
                </Field>
                <Field label="Password">
                  <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
                </Field>
                <ErrorMessage message={error} />
                <button className="button button-full" type="submit" disabled={busy}>
                  {busy ? 'Checking…' : 'Continue'}
                </button>
              </form>
              <p className="hint">After your password, we email you a 6-digit code.</p>
            </>
          )}
        </section>
      </main>
    </>
  );
}
