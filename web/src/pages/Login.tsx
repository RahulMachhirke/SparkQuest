import { useState, type FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../lib/api';
import { useSession } from '../lib/session';
import { resetEvents } from '../lib/live';
import { Brand } from '../components/TopBar';
import { Spinner } from '../components/ui';

export default function Login() {
  const { user, refresh } = useSession();
  const [params] = useSearchParams();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (user) return <Navigate to={params.get('next') ?? (user.role === 'participant' ? '/app' : '/admin')} replace />;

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
          <p className="eyebrow">Technospark Club · Department of IT · PCCOER, Ravet</p>
          <h1 className="auth-title">Sign in to the arena</h1>
          <p className="muted" style={{ marginTop: 8, maxWidth: 360 }}>Use the username and password on your team’s credential slip. Organisers and evaluators use their staff accounts.</p>
        </div>
      </div>
      <form className="auth-form" onSubmit={submit} noValidate>
        <h2>Sign in</h2>
        <div className="field">
          <label htmlFor="u">Username</label>
          <input id="u" className="input mono" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="anv007-2" required />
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
  );
}
