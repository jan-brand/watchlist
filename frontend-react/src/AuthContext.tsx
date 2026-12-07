import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';

interface AuthState {
  username: string | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void | { requiresTotp: true; pendingToken: string }>;
  loginTotp: (pendingToken: string, code: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [username, setUsername] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .me()
      .then((r) => setUsername(r.username))
      .catch(() => setUsername(null))
      .finally(() => setLoading(false));
  }, []);

  const value: AuthState = {
    username,
    loading,
    async login(usernameInput, password) {
      const res = await api.login(usernameInput, password);
      if (res.requires_totp && res.pending_token) {
        return { requiresTotp: true, pendingToken: res.pending_token };
      }
      setUsername(res.username ?? usernameInput);
    },
    async loginTotp(pendingToken, code) {
      const res = await api.loginTotp(pendingToken, code);
      setUsername(res.username);
    },
    async logout() {
      await api.logout();
      setUsername(null);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
