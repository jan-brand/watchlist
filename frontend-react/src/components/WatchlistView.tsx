import { useEffect, useMemo, useState, useCallback } from 'react';
import { api, type Status, type WatchlistItem } from '../api';
import { ItemCard } from './ItemCard';

type SortKey = 'added_desc' | 'title_asc' | 'year_desc' | 'rating_desc';
type ScopeFilter = 'mine' | 'shared';
type StatusFilter = 'all' | Status;
type MediaFilter = 'all' | 'movie' | 'tv';

const STATUS_LABEL: Record<Status, string> = { geplant: 'Geplant', schaue: 'Schaue', fertig: 'Fertig' };

function sortItems(items: WatchlistItem[], sort: SortKey): WatchlistItem[] {
  const copy = [...items];
  switch (sort) {
    case 'title_asc':
      return copy.sort((a, b) => a.title.localeCompare(b.title, 'de'));
    case 'year_desc':
      return copy.sort((a, b) => (b.year ?? '').localeCompare(a.year ?? ''));
    case 'rating_desc':
      return copy.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
    case 'added_desc':
    default:
      return copy.sort((a, b) => b.added_at.localeCompare(a.added_at));
  }
}

export function WatchlistView() {
  const [scope, setScope] = useState<ScopeFilter>('mine');
  const [items, setItems] = useState<WatchlistItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [genreFilter, setGenreFilter] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('added_desc');
  const [subscribedProviders, setSubscribedProviders] = useState<string[]>([]);
  const [otherUsers, setOtherUsers] = useState<string[]>([]);

  useEffect(() => {
    api.getSubscribedProviders().then((s) => setSubscribedProviders(s.subscribed)).catch(() => {});
    api.otherUsers().then((users) => setOtherUsers(users.map((u) => u.username))).catch(() => {});
  }, []);

  const load = useCallback((s: ScopeFilter) => {
    api
      .listWatchlist(s)
      .then(setItems)
      .catch((e) => setError(e instanceof Error ? e.message : 'Laden fehlgeschlagen.'));
  }, []);

  useEffect(() => {
    load(scope);
  }, [scope, load]);

  function update(updated: WatchlistItem) {
    setItems((prev) => (prev ? prev.map((i) => (i.id === updated.id ? updated : i)) : prev));
  }

  async function remove(id: number) {
    await api.deleteItem(id);
    setItems((prev) => (prev ? prev.filter((i) => i.id !== id) : prev));
  }

  const genres = useMemo(() => {
    if (!items) return [];
    const set = new Set<string>();
    items.forEach((i) => i.genres.forEach((g) => set.add(g)));
    return [...set].sort((a, b) => a.localeCompare(b, 'de'));
  }, [items]);

  const visible = useMemo(() => {
    if (!items) return [];
    let filtered = items;
    if (statusFilter !== 'all') filtered = filtered.filter((i) => i.status === statusFilter);
    if (mediaFilter !== 'all') filtered = filtered.filter((i) => i.media_type === mediaFilter);
    if (genreFilter) filtered = filtered.filter((i) => i.genres.includes(genreFilter));
    const q = query.trim().toLowerCase();
    if (q) filtered = filtered.filter((i) => i.title.toLowerCase().includes(q));
    return sortItems(filtered, sort);
  }, [items, statusFilter, mediaFilter, genreFilter, query, sort]);

  return (
    <div className="watchlist-content">
      <div className="toolbar-row">
        <div className="scope-tabs">
          <button type="button" className={scope === 'mine' ? 'active' : ''} onClick={() => setScope('mine')}>
            Meine Liste
          </button>
          <button type="button" className={scope === 'shared' ? 'active' : ''} onClick={() => setScope('shared')}>
            Geteilte Liste
          </button>
        </div>
        <a className="export-link" href={api.exportUrl('csv', scope)}>CSV</a>
        <a className="export-link" href={api.exportUrl('json', scope)}>JSON</a>
      </div>

      <h1>{scope === 'mine' ? 'Meine Popcornliste' : 'Geteilte Popcornliste'}</h1>

      <input
        type="search"
        className="watchlist-search"
        placeholder="In der Popcornliste suchen..."
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="In der Popcornliste suchen"
      />

      <div className="filter-row">
        <div className="status-filter">
          <button type="button" className={statusFilter === 'all' ? 'active' : ''} onClick={() => setStatusFilter('all')}>
            Alle
          </button>
          {(['geplant', 'schaue', 'fertig'] as Status[]).map((s) => (
            <button key={s} type="button" className={statusFilter === s ? 'active' : ''} onClick={() => setStatusFilter(s)}>
              {STATUS_LABEL[s]}
            </button>
          ))}
        </div>

        <div className="status-filter">
          <button type="button" className={mediaFilter === 'all' ? 'active' : ''} onClick={() => setMediaFilter('all')}>
            Alle
          </button>
          <button type="button" className={mediaFilter === 'movie' ? 'active' : ''} onClick={() => setMediaFilter('movie')}>
            Filme
          </button>
          <button type="button" className={mediaFilter === 'tv' ? 'active' : ''} onClick={() => setMediaFilter('tv')}>
            Serien
          </button>
        </div>

        <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sortierung">
          <option value="added_desc">Zuletzt hinzugefuegt</option>
          <option value="title_asc">Titel (A-Z)</option>
          <option value="year_desc">Jahr (neu zuerst)</option>
          <option value="rating_desc">Bewertung</option>
        </select>
      </div>

      {genres.length > 0 && (
        <div className="genre-chips">
          <button type="button" className={genreFilter === null ? 'active' : ''} onClick={() => setGenreFilter(null)}>
            Alle Genres
          </button>
          {genres.map((g) => (
            <button key={g} type="button" className={genreFilter === g ? 'active' : ''} onClick={() => setGenreFilter(g)}>
              {g}
            </button>
          ))}
        </div>
      )}

      {error && <p className="error">{error}</p>}

      <div className="grid">
        {visible.map((item) => (
          <ItemCard
            key={item.id}
            item={item}
            onChange={update}
            onRemove={(id) => void remove(id)}
            subscribedProviders={subscribedProviders}
            otherUsers={otherUsers}
          />
        ))}
        {items && visible.length === 0 && <p>Nichts gefunden.</p>}
      </div>
    </div>
  );
}
