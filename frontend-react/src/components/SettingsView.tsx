import { useEffect, useState } from 'react';
import { api } from '../api';

function ProvidersSection() {
  const [known, setKnown] = useState<string[]>([]);
  const [subscribed, setSubscribed] = useState<string[]>([]);
  const [customInput, setCustomInput] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    Promise.all([api.knownProviders(), api.getSubscribedProviders()]).then(([k, s]) => {
      setKnown(k);
      setSubscribed(s.subscribed);
    });
  }, []);

  function toggle(name: string) {
    setSaved(false);
    setSubscribed((prev) => (prev.includes(name) ? prev.filter((p) => p !== name) : [...prev, name]));
  }

  function addCustom() {
    const name = customInput.trim();
    if (!name || subscribed.includes(name)) return;
    setSubscribed((prev) => [...prev, name]);
    setCustomInput('');
    setSaved(false);
  }

  async function save() {
    await api.setSubscribedProviders(subscribed);
    setSaved(true);
  }

  const extra = subscribed.filter((s) => !known.includes(s));

  return (
    <section className="settings-section">
      <h2>Abonnierte Streaming-Dienste</h2>
      <p>Wird genutzt, um in der Popcornliste hervorzuheben, was du schon abonniert hast.</p>
      <div className="provider-checks">
        {known.map((name) => (
          <label key={name} className="checkbox">
            <input type="checkbox" checked={subscribed.includes(name)} onChange={() => toggle(name)} />
            {name}
          </label>
        ))}
        {extra.map((name) => (
          <label key={name} className="checkbox">
            <input type="checkbox" checked onChange={() => toggle(name)} />
            {name}
          </label>
        ))}
      </div>
      <div className="inline-form">
        <input
          placeholder="Anderer Anbieter..."
          value={customInput}
          onChange={(e) => setCustomInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addCustom()}
        />
        <button type="button" onClick={addCustom}>Hinzufuegen</button>
      </div>
      <button type="button" onClick={() => void save()}>Speichern</button>
      {saved && <span className="saved-hint"> Gespeichert.</span>}
    </section>
  );
}

function NotificationsSection() {
  const [email, setEmail] = useState('');
  const [ntfyTopic, setNtfyTopic] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api.getNotificationSettings().then((s) => {
      setEmail(s.email ?? '');
      setNtfyTopic(s.ntfy_topic ?? '');
    });
  }, []);

  async function save() {
    await api.setNotificationSettings(email, ntfyTopic);
    setSaved(true);
  }

  return (
    <section className="settings-section">
      <h2>Benachrichtigungen</h2>
      <p>Bei neuen Release-Terminen fuer Eintraege auf deiner Liste.</p>
      <label>
        E-Mail
        <input
          type="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setSaved(false);
          }}
          placeholder="du@beispiel.de"
        />
      </label>
      <label>
        ntfy-Topic
        <input
          value={ntfyTopic}
          onChange={(e) => {
            setNtfyTopic(e.target.value);
            setSaved(false);
          }}
          placeholder="z.B. meine-popcornliste-xyz"
        />
      </label>
      <button type="button" onClick={() => void save()}>Speichern</button>
      {saved && <span className="saved-hint"> Gespeichert.</span>}
    </section>
  );
}

function TwoFaSection() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [setupSecret, setSetupSecret] = useState<{ secret: string; otpauth_uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get2fa().then((s) => setEnabled(s.enabled));
  }, []);

  async function startSetup() {
    setError(null);
    setSetupSecret(await api.setup2fa());
  }

  async function confirm() {
    setError(null);
    try {
      await api.confirm2fa(code);
      setEnabled(true);
      setSetupSecret(null);
      setCode('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Code falsch.');
    }
  }

  async function disable() {
    setError(null);
    try {
      await api.disable2fa(password);
      setEnabled(false);
      setPassword('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Passwort falsch.');
    }
  }

  return (
    <section className="settings-section">
      <h2>Zwei-Faktor-Anmeldung</h2>
      {enabled === null && <p>Laedt...</p>}
      {enabled === false && !setupSecret && (
        <button type="button" onClick={() => void startSetup()}>2FA einrichten</button>
      )}
      {setupSecret && (
        <div>
          <p>QR-Code bzw. Secret in deiner Authenticator-App hinterlegen:</p>
          <code className="totp-secret">{setupSecret.secret}</code>
          <label>
            Code zur Bestaetigung
            <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" />
          </label>
          <button type="button" onClick={() => void confirm()}>Bestaetigen und aktivieren</button>
        </div>
      )}
      {enabled === true && (
        <div>
          <p>Zwei-Faktor-Anmeldung ist aktiv.</p>
          <label>
            Passwort zum Deaktivieren
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <button type="button" onClick={() => void disable()}>2FA deaktivieren</button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

function PublicShareSection() {
  const [enabled, setEnabled] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api.getPublicShare().then((s) => {
      setEnabled(s.enabled);
      setToken(s.token);
    });
  }, []);

  async function enable() {
    const s = await api.setPublicShare(true);
    setEnabled(s.enabled);
    setToken(s.token);
  }

  async function regenerate() {
    const s = await api.setPublicShare(true, true);
    setEnabled(s.enabled);
    setToken(s.token);
  }

  async function disable() {
    const s = await api.setPublicShare(false);
    setEnabled(s.enabled);
    setToken(s.token);
  }

  const link = token ? `${window.location.origin}/public/${token}` : '';

  return (
    <section className="settings-section">
      <h2>Oeffentlicher Link</h2>
      <p>Zeigt deine (nicht geteilten) Eintraege ohne Login - nur fuer, wer den Link kennt.</p>
      {!enabled && <button type="button" onClick={() => void enable()}>Link aktivieren</button>}
      {enabled && (
        <div className="inline-form">
          <input readOnly value={link} />
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(link);
              setCopied(true);
            }}
          >
            {copied ? 'Kopiert!' : 'Kopieren'}
          </button>
          <button type="button" onClick={() => void regenerate()}>Neu erzeugen</button>
          <button type="button" className="remove" onClick={() => void disable()}>Deaktivieren</button>
        </div>
      )}
    </section>
  );
}

export function SettingsView() {
  return (
    <div className="settings-view">
      <h1>Einstellungen</h1>
      <ProvidersSection />
      <NotificationsSection />
      <TwoFaSection />
      <PublicShareSection />
    </div>
  );
}
