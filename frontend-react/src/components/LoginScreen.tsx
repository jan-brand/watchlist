import { useState, type FormEvent } from 'react';
import { useAuth } from '../AuthContext';
import { ApiError } from '../api';
import { ThemeToggle } from './ThemeToggle';

export function LoginScreen() {
  const { login, loginTotp } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await login(username, password);
      if (result?.requiresTotp) {
        setPendingToken(result.pendingToken);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Anmeldung fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  async function handleTotp(e: FormEvent) {
    e.preventDefault();
    if (!pendingToken) return;
    setError(null);
    setBusy(true);
    try {
      await loginTotp(pendingToken, code);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '2FA-Code falsch.');
    } finally {
      setBusy(false);
    }
  }

  if (pendingToken) {
    return (
      <div className="login-screen">
        <form onSubmit={handleTotp}>
          <h1>Zwei-Faktor-Code</h1>
          <label htmlFor="totp-code">Code aus deiner Authenticator-App</label>
          <input id="totp-code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoFocus />
          {error && <p className="error">{error}</p>}
          <button type="submit" disabled={busy}>Bestaetigen</button>
        </form>
      </div>
    );
  }

  return (
    <div className="login-screen">
      <div className="login-theme-toggle"><ThemeToggle /></div>
      <form onSubmit={handleLogin}>
        <h1>Popcornliste</h1>
        <label htmlFor="username">Benutzername</label>
        <input id="username" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
        <label htmlFor="password">Passwort</label>
        <input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>Anmelden</button>
      </form>
    </div>
  );
}
