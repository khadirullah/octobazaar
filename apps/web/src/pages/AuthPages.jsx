import { startTransition, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { ErrorMessage, Field, OtpForm, SuccessMessage, useCountdown } from '../components/common.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { safeNextPath } from '../lib/navigation.js';
import { checkEmail, checkName, checkPassword, checkPhone, hasErrors, phoneInput } from '../lib/validation.js';

function useNextPath() {
  const [searchParams] = useSearchParams();
  return safeNextPath(searchParams.get('next'));
}

export function LoginPage() {
  const { user, sessionEnded, logIn } = useAuth();
  const navigate = useNavigate();
  const next = useNextPath();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsOtp, setNeedsOtp] = useState(false);

  if (user && !needsOtp) return <Navigate to={next} replace />;

  // Drawn alone, the new login would turn this page into an empty redirect for a
  // frame before the next page arrives. Inside one transition, React draws the
  // login and the next page together.
  function finish(result) {
    startTransition(() => {
      logIn(result.token);
      navigate(next, { replace: true });
    });
  }

  async function sendLogin() {
    return api('/api/users/login', { method: 'POST', body: { email: email.trim(), password } });
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    const emailProblem = checkEmail(email);
    if (emailProblem || !password) {
      setError(emailProblem || 'Enter your password');
      return;
    }
    setBusy(true);
    try {
      const result = await sendLogin();
      if (result.otpRequired) {
        setBusy(false);
        setNeedsOtp(true);
      } else {
        // The page moves on inside a transition, which draws a few frames after an
        // ordinary update. Turning the button back first would show it clickable for
        // a moment, so it stays busy until the next page arrives.
        finish(result);
      }
    } catch (problem) {
      setError(problem.message);
      setBusy(false);
    }
  }

  // Staff accounts get a second step with a code sent by email.
  if (needsOtp) {
    return (
      <section className="auth-card">
        <h1>Enter your login code</h1>
        <OtpForm
          sentTo={email.trim()}
          submitLabel="Log in"
          onSubmit={async (otp) => {
            const result = await api('/api/users/login/verify-otp', {
              method: 'POST',
              body: { email: email.trim(), otp },
            });
            finish(result);
          }}
          onResend={sendLogin}
        />
      </section>
    );
  }

  return (
    <section className="auth-card">
      <h1>Log in</h1>
      {sessionEnded && (
        <p className="alert alert-info" role="status">
          Your session ended. Log in again to carry on.
        </p>
      )}
      <form onSubmit={submit} noValidate>
        <Field label="Email">
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" autoFocus />
        </Field>
        <Field label="Password">
          <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
        </Field>
        <ErrorMessage message={error} />
        <button className="button button-full" type="submit" disabled={busy}>
          {busy ? 'Logging in…' : 'Log in'}
        </button>
      </form>
      <p className="auth-links">
        <Link to="/forgot-password">Forgot your password?</Link>
      </p>
      <p className="auth-links">
        New here? <Link to={`/register?next=${encodeURIComponent(next)}`}>Create an account</Link>
      </p>
    </section>
  );
}

export function RegisterPage() {
  const { user, logIn } = useAuth();
  const navigate = useNavigate();
  const next = useNextPath();

  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);

  // Right after sign-up the new login arrives before the move to the verify page,
  // so a user who has not verified yet must go there from this check too.
  if (user) {
    const target = user.emailVerified ? next : `/verify-email?next=${encodeURIComponent(next)}`;
    return <Navigate to={target} replace />;
  }

  // `keep` tidies what was typed, such as the phone field keeping only digits.
  function update(field, keep = (text) => text) {
    return (event) => setForm({ ...form, [field]: keep(event.target.value) });
  }

  async function submit(event) {
    event.preventDefault();
    setServerError('');
    const problems = {};
    const nameProblem = checkName(form.name);
    if (nameProblem) problems.name = nameProblem;
    const emailProblem = checkEmail(form.email);
    if (emailProblem) problems.email = emailProblem;
    const phoneProblem = checkPhone(form.phone);
    if (phoneProblem) problems.phone = phoneProblem;
    const passwordProblem = checkPassword(form.password);
    if (passwordProblem) problems.password = passwordProblem;
    if (form.password !== form.confirm) problems.confirm = 'The two passwords do not match';
    setErrors(problems);
    if (hasErrors(problems)) return;

    setBusy(true);
    try {
      const result = await api('/api/users/register', {
        method: 'POST',
        body: {
          name: form.name.trim(),
          email: form.email.trim(),
          phone: form.phone.trim(),
          password: form.password,
        },
      });
      // One transition draws the login and the verify page together, with no
      // empty redirect frame in between. The button stays busy until then, because
      // turning it back first would show it clickable for a moment.
      startTransition(() => {
        logIn(result.token);
        navigate(`/verify-email?next=${encodeURIComponent(next)}`, { replace: true });
      });
    } catch (problem) {
      setServerError(problem.message);
      setBusy(false);
    }
  }

  return (
    <section className="auth-card">
      <h1>Create your account</h1>
      <form onSubmit={submit} noValidate>
        <Field label="Full name" error={errors.name}>
          <input value={form.name} onChange={update('name')} autoComplete="name" autoFocus />
        </Field>
        <Field label="Email" error={errors.email}>
          <input type="email" value={form.email} onChange={update('email')} autoComplete="email" />
        </Field>
        <Field label="Mobile number" error={errors.phone}>
          <input value={form.phone} onChange={update('phone', phoneInput)} inputMode="numeric" autoComplete="tel-national" />
        </Field>
        <Field label="Password" error={errors.password} hint="At least 8 characters">
          <input type="password" value={form.password} onChange={update('password')} autoComplete="new-password" />
        </Field>
        <Field label="Type the password again" error={errors.confirm}>
          <input type="password" value={form.confirm} onChange={update('confirm')} autoComplete="new-password" />
        </Field>
        <ErrorMessage message={serverError} />
        <button className="button button-full" type="submit" disabled={busy}>
          {busy ? 'Creating your account…' : 'Create account'}
        </button>
      </form>
      <p className="auth-links">
        Already have an account? <Link to={`/login?next=${encodeURIComponent(next)}`}>Log in</Link>
      </p>
    </section>
  );
}

export function VerifyEmailPage() {
  const { user, logIn } = useAuth();
  const navigate = useNavigate();
  const next = useNextPath();

  if (!user) return <Navigate to="/login?next=/verify-email" replace />;
  if (user.emailVerified) {
    return (
      <section className="auth-card">
        <h1>Your email is verified</h1>
        <p>You can check out whenever you are ready.</p>
        <Link className="button" to={next}>
          Continue
        </Link>
      </section>
    );
  }

  return (
    <section className="auth-card">
      <h1>Verify your email</h1>
      <OtpForm
        sentTo={user.email}
        submitLabel="Verify email"
        onSubmit={async (otp) => {
          const result = await api('/api/users/verify-email', { method: 'POST', body: { otp } });
          // The router draws a page change a few frames after an ordinary update.
          // Drawn alone, the verified login would show the "already verified" card
          // and drop the banner above the form before the next page arrives.
          // Inside one transition, React draws the login and the page together.
          startTransition(() => {
            logIn(result.token);
            navigate(next, { replace: true });
          });
        }}
        onResend={() => api('/api/users/verify-email/resend', { method: 'POST' })}
      />
      <p className="hint">Check your spam folder if the email does not show up within a minute.</p>
    </section>
  );
}

export function ForgotPasswordPage() {
  const [step, setStep] = useState('email');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  // The service sends a new code at most once a minute. It gives the same answer
  // whether it sent one or not, so nobody can use it to find out which emails have
  // accounts. The page counts the minute itself, so every code it asks for is sent.
  const [secondsLeft, setSecondsLeft] = useCountdown(0);

  async function sendCode(event) {
    event?.preventDefault();
    setError('');
    const problem = checkEmail(email);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    try {
      const result = await api('/api/users/password/forgot', { method: 'POST', body: { email: email.trim() } });
      setMessage(result?.message || 'If that email has an account, we sent it a code.');
      setStep('reset');
      setOtp('');
      setSecondsLeft(60);
    } catch (problemFromServer) {
      setError(problemFromServer.message);
    } finally {
      setBusy(false);
    }
  }

  async function reset(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (!/^\d{6}$/.test(otp)) {
      setError('The code has 6 digits');
      return;
    }
    const passwordProblem = checkPassword(newPassword);
    if (passwordProblem) {
      setError(passwordProblem);
      return;
    }
    setBusy(true);
    try {
      await api('/api/users/password/reset', {
        method: 'POST',
        body: { email: email.trim(), otp, newPassword },
      });
      setStep('done');
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  if (step === 'done') {
    return (
      <section className="auth-card">
        <h1>Password changed</h1>
        <p>Log in with your new password.</p>
        <Link className="button" to="/login">
          Log in
        </Link>
      </section>
    );
  }

  if (step === 'reset') {
    return (
      <section className="auth-card">
        <h1>Set a new password</h1>
        <SuccessMessage message={message} />
        <form onSubmit={reset} noValidate>
          <Field label="Code from the email">
            <input
              className="otp-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={otp}
              onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))}
              autoFocus
            />
          </Field>
          <Field label="New password" hint="At least 8 characters">
            <input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" />
          </Field>
          <ErrorMessage message={error} />
          <div className="form-actions">
            <button className="button" type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Change password'}
            </button>
            <button className="button button-light" type="button" onClick={sendCode} disabled={busy || secondsLeft > 0}>
              {secondsLeft > 0 ? `Send a new code in ${secondsLeft}s` : 'Send a new code'}
            </button>
          </div>
        </form>
      </section>
    );
  }

  return (
    <section className="auth-card">
      <h1>Forgot your password?</h1>
      <p>Enter your email and we will send you a code to set a new one.</p>
      <form onSubmit={sendCode} noValidate>
        <Field label="Email">
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" autoFocus />
        </Field>
        <ErrorMessage message={error} />
        <button className="button button-full" type="submit" disabled={busy}>
          {busy ? 'Sending…' : 'Send code'}
        </button>
      </form>
      <p className="auth-links">
        <Link to="/login">Back to log in</Link>
      </p>
    </section>
  );
}
