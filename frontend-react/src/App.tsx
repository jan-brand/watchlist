import { useState } from 'react';
import { AuthProvider, useAuth } from './AuthContext';
import { LoginScreen } from './components/LoginScreen';
import { WatchlistView } from './components/WatchlistView';
import { RandomPicker } from './components/RandomPicker';
import { SettingsView } from './components/SettingsView';
import { ThemeToggle } from './components/ThemeToggle';
import './App.css';

type Tab = 'watchlist' | 'random' | 'settings';

function AppShell() {
  const { username, logout } = useAuth();
  const [tab, setTab] = useState<Tab>('watchlist');

  return (
    <div className="app-shell">
      <header>
        <div className="brand">Marquee</div>
        <nav className="main-nav">
          <button type="button" className={tab === 'watchlist' ? 'active' : ''} onClick={() => setTab('watchlist')}>
            Watchlist
          </button>
          <button type="button" className={tab === 'random' ? 'active' : ''} onClick={() => setTab('random')}>
            Was soll ich schauen?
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
        {tab === 'random' && <RandomPicker />}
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
