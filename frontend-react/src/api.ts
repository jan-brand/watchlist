// Leer = relative Pfade ("/api/...") gegen den eigenen Ursprung. Das ist
// in Produktion richtig, weil das Backend den Frontend-Build selbst mit
// ausliefert (ServeStaticModule) - beides laeuft also auf demselben
// Origin/Port. Nur im lokalen "npm run dev" (Vite auf z.B. :5173,
// Backend separat auf :8000) wird ueber .env.development auf
// localhost:8000 gezeigt.
const API_BASE = import.meta.env.VITE_API_BASE ?? '';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });

  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.message ?? detail;
    } catch {
      // ignore - no JSON body
    }
    throw new ApiError(res.status, detail);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export interface WatchlistItem {
  id: number;
  tmdb_id: number;
  media_type: 'movie' | 'tv';
  title: string;
  year: string | null;
  overview: string | null;
  poster_url: string | null;
  status: 'geplant' | 'schaue' | 'fertig';
  rating: number | null;
  genres: string[];
  runtime_minutes: number | null;
  is_shared: boolean;
  added_by_username: string | null;
}

export interface SearchResult {
  tmdb_id: number;
  media_type: 'movie' | 'tv';
  title: string;
  year: string | null;
  overview: string | null;
  poster_url: string | null;
}

export const api = {
  me: () => request<{ username: string }>('/api/me'),
  login: (username: string, password: string) =>
    request<{ ok: true; username?: string; requires_totp?: boolean; pending_token?: string }>('/api/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  loginTotp: (pendingToken: string, code: string) =>
    request<{ ok: true; username: string }>('/api/login/totp', {
      method: 'POST',
      body: JSON.stringify({ pending_token: pendingToken, code }),
    }),
  logout: () => request('/api/logout', { method: 'POST' }),
  search: (q: string) => request<SearchResult[]>(`/api/search?q=${encodeURIComponent(q)}`),
  listWatchlist: (scope: 'mine' | 'shared' = 'mine') =>
    request<WatchlistItem[]>(`/api/watchlist?scope=${scope}`),
  addToWatchlist: (tmdbId: number, mediaType: string, shared = false) =>
    request<WatchlistItem>('/api/watchlist', {
      method: 'POST',
      body: JSON.stringify({ tmdb_id: tmdbId, media_type: mediaType, shared }),
    }),
  updateItem: (id: number, updates: Partial<Pick<WatchlistItem, 'status' | 'rating'>> & { notes?: string }) =>
    request<WatchlistItem>(`/api/watchlist/${id}`, { method: 'PATCH', body: JSON.stringify(updates) }),
  deleteItem: (id: number) => request(`/api/watchlist/${id}`, { method: 'DELETE' }),
};
