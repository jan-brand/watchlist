import { AuthProvider, useAuth } from './AuthContext';
import { LoginScreen } from './components/LoginScreen';
import { WatchlistView } from './components/WatchlistView';
import './App.css';

function Shell() {
  const { username, loading } = useAuth();
  if (loading) return null;
  return username ? <WatchlistView /> : <LoginScreen />;
}

function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}

export default App;
