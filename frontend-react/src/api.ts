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
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export type MediaType = 'movie' | 'tv';
export type Status = 'geplant' | 'schaue' | 'fertig';

export interface WatchlistItem {
  id: number;
  tmdb_id: number;
  media_type: MediaType;
  title: string;
  original_title: string | null;
  year: string | null;
  overview: string | null;
  poster_url: string | null;
  providers: WatchProviders | null;
  providers_checked_at: string | null;
  status: Status;
  rating: number | null;
  notes: string | null;
  genres: string[];
  release_date: string | null;
  runtime_minutes: number | null;
  vote_average: number | null;
  vote_count: number | null;
  watched_season: number | null;
  watched_episode: number | null;
  is_shared: boolean;
  added_by_username: string | null;
  added_at: string;
}

export interface SearchResult {
  tmdb_id: number;
  media_type: MediaType;
  title: string;
  year: string | null;
  overview: string | null;
  poster_url: string | null;
  in_watchlist: boolean;
}

export interface ProviderEntry {
  name: string;
  logo_url: string | null;
}

export interface WatchProviders {
  region?: string;
  available?: boolean;
  link?: string | null;
  flatrate?: ProviderEntry[];
  rent?: ProviderEntry[];
  buy?: ProviderEntry[];
  free?: ProviderEntry[];
  ads?: ProviderEntry[];
}

export interface CommonRegionProviders extends WatchProviders {
  label: string;
}

export interface Suggestion {
  id: number;
  tmdb_id: number;
  media_type: MediaType;
  title: string;
  year: string | null;
  poster_url: string | null;
  from_username: string;
  created_at: string;
  providers: WatchProviders | null;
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
  updateItem: (
    id: number,
    updates: Partial<{
      status: Status;
      rating: number | null;
      notes: string | null;
      watched_season: number | null;
      watched_episode: number | null;
    }>,
  ) => request<WatchlistItem>(`/api/watchlist/${id}`, { method: 'PATCH', body: JSON.stringify(updates) }),
  deleteItem: (id: number) => request(`/api/watchlist/${id}`, { method: 'DELETE' }),
  refreshItem: (id: number) => request<WatchlistItem>(`/api/watchlist/${id}/refresh`, { method: 'POST' }),
  providersForRegion: (id: number, region: string) =>
    request<WatchProviders>(`/api/watchlist/${id}/providers?region=${encodeURIComponent(region)}`),
  providersForCommonRegions: (id: number) =>
    request<CommonRegionProviders[]>(`/api/watchlist/${id}/providers/common`),
  trailer: (id: number) => request<{ youtube_key: string | null }>(`/api/watchlist/${id}/trailer`),
  similar: (id: number) => request<SearchResult[]>(`/api/watchlist/${id}/similar`),
  exportUrl: (format: 'json' | 'csv', scope: 'mine' | 'shared' = 'mine') =>
    `${API_BASE}/api/watchlist/export?format=${format}&scope=${scope}`,

  knownProviders: () => request<string[]>('/api/providers/known'),
  getSubscribedProviders: () => request<{ subscribed: string[] }>('/api/account/providers'),
  setSubscribedProviders: (subscribed: string[]) =>
    request('/api/account/providers', { method: 'PUT', body: JSON.stringify({ subscribed }) }),

  getNotificationSettings: () => request<{ email: string | null; ntfy_topic: string | null }>('/api/account/notifications'),
  setNotificationSettings: (email: string, ntfyTopic: string) =>
    request('/api/account/notifications', { method: 'PUT', body: JSON.stringify({ email, ntfy_topic: ntfyTopic }) }),

  get2fa: () => request<{ enabled: boolean }>('/api/account/2fa'),
  setup2fa: () => request<{ secret: string; otpauth_uri: string }>('/api/account/2fa/setup', { method: 'POST' }),
  confirm2fa: (code: string) =>
    request<{ ok: true; enabled: true }>('/api/account/2fa/confirm', { method: 'POST', body: JSON.stringify({ code }) }),
  disable2fa: (password: string) =>
    request<{ ok: true; enabled: false }>('/api/account/2fa/disable', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  getPublicShare: () => request<{ enabled: boolean; token: string | null }>('/api/account/public-share'),
  setPublicShare: (enabled: boolean, regenerate = false) =>
    request<{ enabled: boolean; token: string | null }>('/api/account/public-share', {
      method: 'PUT',
      body: JSON.stringify({ enabled, regenerate }),
    }),

  otherUsers: () => request<{ username: string }[]>('/api/users'),
  suggest: (itemId: number, toUsername: string) =>
    request<{ ok: true; already_suggested?: boolean }>(`/api/watchlist/${itemId}/suggest`, {
      method: 'POST',
      body: JSON.stringify({ to_username: toUsername }),
    }),
  listSuggestions: () => request<Suggestion[]>('/api/suggestions'),
  acceptSuggestion: (id: number) => request<WatchlistItem>(`/api/suggestions/${id}/accept`, { method: 'POST' }),
  dismissSuggestion: (id: number) => request(`/api/suggestions/${id}/dismiss`, { method: 'POST' }),
};
