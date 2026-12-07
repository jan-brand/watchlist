import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './AuthContext';
import { LoginScreen } from './components/LoginScreen';
import { WatchlistView } from './components/WatchlistView';
import { AddView } from './components/AddView';
import { RandomPicker } from './components/RandomPicker';
import { SettingsView } from './components/SettingsView';
import { SuggestionsInbox } from './components/SuggestionsInbox';
import { ThemeToggle } from './components/ThemeToggle';
import { api } from './api';
import './App.css';

type Tab = 'watchlist' | 'add' | 'random' | 'suggestions' | 'settings';

function AppShell() {
  const { username, logout } = useAuth();
  const [tab, setTab] = useState<Tab>('watchlist');
  const [suggestionCount, setSuggestionCount] = useState(0);

  useEffect(() => {
    api.listSuggestions().then((rows) => setSuggestionCount(rows.length)).catch(() => {});
  }, []);

  return (
    <div className="app-shell">
      <header>
        <div className="brand">Popcornliste</div>
        <nav className="main-nav">
          <button type="button" className={tab === 'watchlist' ? 'active' : ''} onClick={() => setTab('watchlist')}>
            Popcornliste
          </button>
          <button type="button" className={tab === 'add' ? 'active' : ''} onClick={() => setTab('add')}>
            Hinzufügen
          </button>
          <button type="button" className={tab === 'random' ? 'active' : ''} onClick={() => setTab('random')}>
            Was soll ich schauen?
          </button>
          <button type="button" className={tab === 'suggestions' ? 'active' : ''} onClick={() => setTab('suggestions')}>
            Vorschläge{suggestionCount > 0 ? ` (${suggestionCount})` : ''}
          </button>
          <button type="button" className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}>
            Einstellungen
          </button>
        </nav>
        <div className="who">
          {username}
          <ThemeToggle />
          <button type="button" onClick={() => void logout()}>Abmelden</button>
        </div>
      </header>

      <main>
        {tab === 'watchlist' && <WatchlistView />}
        {tab === 'add' && <AddView />}
        {tab === 'random' && <RandomPicker />}
        {tab === 'suggestions' && <SuggestionsInbox onCountChange={setSuggestionCount} />}
        {tab === 'settings' && <SettingsView />}
      </main>
    </div>
  );
}

function Shell() {
  const { username, loading } = useAuth();
  if (loading) return null;
  return username ? <AppShell /> : <LoginScreen />;
}

function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}

export default App;
