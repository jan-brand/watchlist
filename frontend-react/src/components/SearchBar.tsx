import { useState, type KeyboardEvent } from 'react';
import { api, type SearchResult } from '../api';

export function SearchBar({ onAdded }: { onAdded?: () => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function runSearch() {
    const q = query.trim();
    if (q.length < 2) return;
    setError(null);
    try {
      setResults(await api.search(q));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Suche fehlgeschlagen.');
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') void runSearch();
  }

  async function add(result: SearchResult) {
    setBusyId(result.tmdb_id);
    try {
      await api.addToWatchlist(result.tmdb_id, result.media_type);
      setResults((prev) => (prev ? prev.filter((r) => r.tmdb_id !== result.tmdb_id) : prev));
      onAdded?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Hinzufuegen fehlgeschlagen.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="search-bar">
      <div className="search-row">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Film oder Serie suchen..."
          aria-label="Suche"
        />
        <button type="button" onClick={() => void runSearch()}>Suchen</button>
        {results && (
          <button type="button" className="ghost" onClick={() => setResults(null)}>Schliessen</button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {results && (
        <div className="grid search-results">
          {results.length === 0 && <p>Keine Treffer.</p>}
          {results.map((r) => (
            <div className="card search-result" key={`${r.media_type}-${r.tmdb_id}`}>
              {r.poster_url ? (
                <img className="poster" src={r.poster_url} alt="" />
              ) : (
                <div className="poster-placeholder" aria-hidden="true">{r.media_type === 'movie' ? '\u{1F3AC}' : '\u{1F4FA}'}</div>
              )}
              <div className="card-body">
                <div className="title">{r.title}{r.year ? ` (${r.year})` : ''}</div>
                <div className="meta">{r.media_type === 'movie' ? 'Film' : 'Serie'}</div>
                {r.in_watchlist ? (
                  <button type="button" className="add-button added" disabled>
                    Bereits in der Popcornliste
                  </button>
                ) : (
                  <button type="button" className="add-button" disabled={busyId === r.tmdb_id} onClick={() => void add(r)}>
                    {busyId === r.tmdb_id ? 'Fuege hinzu...' : 'Zur Popcornliste hinzufuegen'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
