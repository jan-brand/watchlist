import { useEffect, useState, useCallback } from 'react';
import { api, type WatchlistItem } from '../api';
import { useAuth } from '../AuthContext';

const STATUSES: WatchlistItem['status'][] = ['geplant', 'schaue', 'fertig'];
const STATUS_LABEL: Record<WatchlistItem['status'], string> = {
  geplant: 'Geplant',
  schaue: 'Schaue',
  fertig: 'Fertig',
};

export function WatchlistView() {
  const { username, logout } = useAuth();
  const [items, setItems] = useState<WatchlistItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .listWatchlist('mine')
      .then(setItems)
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function setStatus(id: number, status: WatchlistItem['status']) {
    const scrollY = window.scrollY;
    const updated = await api.updateItem(id, { status });
    setItems((prev) => (prev ? prev.map((i) => (i.id === id ? updated : i)) : prev));
    window.scrollTo(0, scrollY);
  }

  async function remove(id: number) {
    await api.deleteItem(id);
    setItems((prev) => (prev ? prev.filter((i) => i.id !== id) : prev));
  }

  return (
    <div className="watchlist-view">
      <header>
        <div className="brand">Marquee</div>
        <div className="who">
          {username}
          <button type="button" onClick={() => void logout()}>Abmelden</button>
        </div>
      </header>

      <h1>Meine Watchlist</h1>
      {error && <p className="error">{error}</p>}

      <div className="grid">
        {items?.map((item) => (
          <div className="card" key={item.id}>
            <div className="poster-placeholder" aria-hidden="true">{item.media_type === 'movie' ? '🎬' : '📺'}</div>
            <div className="card-body">
              <div className="title">{item.title}{item.year ? ` (${item.year})` : ''}</div>
              <div className="meta">{item.media_type === 'movie' ? 'Film' : 'Serie'}</div>
              <div className="status-row">
                {STATUSES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={s === item.status ? 'active' : ''}
                    onClick={() => void setStatus(item.id, s)}
                  >
                    {STATUS_LABEL[s]}
                  </button>
                ))}
              </div>
              <button type="button" className="remove" onClick={() => void remove(item.id)}>Entfernen</button>
            </div>
          </div>
        ))}
        {items?.length === 0 && <p>Noch nichts auf deiner Liste.</p>}
      </div>
    </div>
  );
}
