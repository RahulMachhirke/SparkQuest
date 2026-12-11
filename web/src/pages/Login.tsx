import { useState, type FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { api, errorMessage } from '../lib/api';
import { useSession } from '../lib/session';
import { resetEvents } from '../lib/live';
import { Brand, ThemeToggle } from '../components/TopBar';
import { Spinner } from '../components/ui';

export default function Login() {
  const { user, refresh } = useSession();
  const [params] = useSearchParams();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Only follow `next` to a path on this site: "/x" yes, "//host", "/\host" or "https://..." no.
  const next = params.get('next');
  const safeNext = next && /^\/(?![/\\])/.test(next) && !/[\s\\]/.test(next) ? next : null;
  if (user) return <Navigate to={safeNext ?? (user.role === 'participant' ? '/app' : '/admin')} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/auth/login', { username, password });
      resetEvents();
      // refresh() sets the user; the render above then redirects to `next` or the role's home.
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <div className="auth-side">
        <Brand />
        <div>
          <p className="hero-kicker">Technospark Club · Department of IT · PCCOER, Ravet</p>
          <h1 className="auth-title">Sign in to<br />the arena.</h1>
          <p className="auth-copy">Use your team’s login from the credential slip (one per team, for example anv007). Organisers and evaluators use their staff accounts.</p>
        </div>
        <p className="hero-tag">Ignite the impossible.</p>
      </div>
      <div className="auth-main">
      <div className="auth-theme"><ThemeToggle /></div>
      <form className="auth-form" onSubmit={submit} noValidate>
        <div>
          <h2>Welcome back</h2>
          <p className="small muted" style={{ marginTop: 4 }}>Sign in with your ANVAY account.</p>
        </div>
        <div className="field">
          <label htmlFor="u">Username</label>
          <input id="u" className="input mono" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="anv007" required />
        </div>
        <div className="field">
          <label htmlFor="p">Password</label>
          <input id="p" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required aria-invalid={!!error} aria-describedby={error ? 'login-err' : undefined} />
        </div>
        {error && <p id="login-err" className="error-text" role="alert">{error}</p>}
        <button className="btn primary lg" type="submit" disabled={busy || !username || !password}>
          {busy && <Spinner label="Signing in" />} Sign in
        </button>
        <p className="hint">Lost your slip? Ask the help desk — organisers can reset a member’s password.</p>
      </form>
      </div>
    </div>
  );
}
