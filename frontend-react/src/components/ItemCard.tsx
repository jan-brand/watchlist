import { useState } from 'react';
import { api, type CommonRegionProviders, type SearchResult, type Status, type WatchlistItem } from '../api';
import { StarRating } from './StarRating';

const STATUSES: Status[] = ['geplant', 'schaue', 'fertig'];
const STATUS_LABEL: Record<Status, string> = {
  geplant: 'Geplant',
  schaue: 'Schaue',
  fertig: 'Fertig',
};

function providerNames(item: WatchlistItem): string[] {
  const p = item.providers;
  if (!p) return [];
  const names = [...(p.flatrate ?? []), ...(p.rent ?? []), ...(p.buy ?? [])].map((x) => x.provider_name);
  return [...new Set(names)];
}

export function ItemCard({
  item,
  onChange,
  onRemove,
}: {
  item: WatchlistItem;
  onChange: (updated: WatchlistItem) => void;
  onRemove: (id: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState(item.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [trailerKey, setTrailerKey] = useState<string | null | undefined>(undefined);
  const [similar, setSimilar] = useState<SearchResult[] | null>(null);
  const [regionResults, setRegionResults] = useState<CommonRegionProviders[] | null>(null);

  function preservingScroll<T>(fn: () => Promise<T>): Promise<T> {
    const y = window.scrollY;
    return fn().finally(() => window.scrollTo(0, y));
  }

  async function setStatus(status: Status) {
    const updated = await preservingScroll(() => api.updateItem(item.id, { status }));
    onChange(updated);
  }

  async function setRating(rating: number) {
    const updated = await preservingScroll(() => api.updateItem(item.id, { rating }));
    onChange(updated);
  }

  async function saveNotes() {
    const updated = await api.updateItem(item.id, { notes: notes || null });
    onChange(updated);
  }

  async function saveEpisodeProgress(season: number | null, episode: number | null) {
    const updated = await api.updateItem(item.id, { watched_season: season, watched_episode: episode });
    onChange(updated);
  }

  async function refresh() {
    setBusy(true);
    setError(null);
    try {
      onChange(await api.refreshItem(item.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Aktualisieren fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  async function loadTrailer() {
    try {
      const { youtube_key } = await api.trailer(item.id);
      setTrailerKey(youtube_key);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Trailer konnte nicht geladen werden.');
    }
  }

  async function loadSimilar() {
    if (similar) {
      setSimilar(null);
      return;
    }
    try {
      setSimilar(await api.similar(item.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Aehnliche Titel konnten nicht geladen werden.');
    }
  }

  async function addSimilar(result: SearchResult) {
    await api.addToWatchlist(result.tmdb_id, result.media_type);
    setSimilar((prev) => (prev ? prev.filter((r) => r.tmdb_id !== result.tmdb_id) : prev));
  }

  async function checkCommonRegions() {
    if (regionResults) {
      setRegionResults(null);
      return;
    }
    try {
      setRegionResults(await api.providersForCommonRegions(item.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verfuegbarkeit konnte nicht geprueft werden.');
    }
  }

  const providers = providerNames(item);

  return (
    <div className="card">
      <div className="card-main">
        {item.poster_url ? (
          <img className="poster" src={item.poster_url} alt="" loading="lazy" />
        ) : (
          <div className="poster-placeholder" aria-hidden="true">{item.media_type === 'movie' ? '\u{1F3AC}' : '\u{1F4FA}'}</div>
        )}
        <div className="card-body">
        <div className="title">{item.title}{item.year ? ` (${item.year})` : ''}</div>
        <div className="meta">
          {item.media_type === 'movie' ? 'Film' : 'Serie'}
          {item.runtime_minutes ? ` · ${item.runtime_minutes} Min.` : ''}
          {item.added_by_username ? ` · von ${item.added_by_username}` : ''}
        </div>

        {providers.length > 0 && (
          <div className="providers">{providers.join(' · ')}</div>
        )}

        <div className="status-row">
          {STATUSES.map((s) => (
            <button key={s} type="button" className={s === item.status ? 'active' : ''} onClick={() => void setStatus(s)}>
              {STATUS_LABEL[s]}
            </button>
          ))}
        </div>

        <StarRating value={item.rating} onChange={(r) => void setRating(r)} />

        <button type="button" className="ghost toggle-details" onClick={() => setOpen((v) => !v)}>
          {open ? 'Details ausblenden' : 'Details'}
        </button>
        </div>
      </div>

        {open && (
          <div className="details">
            {item.overview && <p className="overview">{item.overview}</p>}
            {item.genres.length > 0 && <div className="genres">{item.genres.join(' · ')}</div>}

            {item.media_type === 'tv' && (
              <div className="episode-progress">
                <label>
                  Staffel
                  <input
                    type="number"
                    min={0}
                    defaultValue={item.watched_season ?? ''}
                    onBlur={(e) =>
                      void saveEpisodeProgress(e.target.value ? parseInt(e.target.value, 10) : null, item.watched_episode)
                    }
                  />
                </label>
                <label>
                  Folge
                  <input
                    type="number"
                    min={0}
                    defaultValue={item.watched_episode ?? ''}
                    onBlur={(e) =>
                      void saveEpisodeProgress(item.watched_season, e.target.value ? parseInt(e.target.value, 10) : null)
                    }
                  />
                </label>
              </div>
            )}

            <label className="notes-field">
              Notizen
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => void saveNotes()} rows={2} />
            </label>

            <div className="detail-actions">
              <button type="button" onClick={() => void refresh()} disabled={busy}>
                {busy ? 'Aktualisiere...' : 'Verfuegbarkeit aktualisieren'}
              </button>
              <button type="button" onClick={() => void checkCommonRegions()}>
                {regionResults ? 'Laender ausblenden' : 'In gaengigen Laendern pruefen'}
              </button>
              <button type="button" onClick={() => void loadTrailer()}>Trailer</button>
              <button type="button" onClick={() => void loadSimilar()}>
                {similar ? 'Aehnliche ausblenden' : 'Aehnliche Titel'}
              </button>
              <button type="button" className="remove" onClick={() => onRemove(item.id)}>Entfernen</button>
            </div>

            {trailerKey !== undefined && (
              <div className="trailer">
                {trailerKey ? (
                  <iframe
                    width="100%"
                    height="200"
                    src={`https://www.youtube.com/embed/${trailerKey}`}
                    title="Trailer"
                    allowFullScreen
                  />
                ) : (
                  <p>Kein Trailer gefunden.</p>
                )}
              </div>
            )}

            {regionResults && (
              <ul className="region-results">
                {regionResults.map((r) => {
                  const names = [...(r.flatrate ?? []), ...(r.rent ?? []), ...(r.buy ?? [])].map((x) => x.provider_name);
                  return (
                    <li key={r.label}>
                      <strong>{r.label}:</strong> {names.length ? [...new Set(names)].join(', ') : 'nicht verfuegbar'}
                    </li>
                  );
                })}
              </ul>
            )}

            {similar && (
              <div className="grid similar-grid">
                {similar.length === 0 && <p>Keine aehnlichen Titel gefunden.</p>}
                {similar.map((r) => (
                  <div className="card search-result" key={`${r.media_type}-${r.tmdb_id}`}>
                    {r.poster_url ? <img className="poster" src={r.poster_url} alt="" /> : null}
                    <div className="card-body">
                      <div className="title">{r.title}{r.year ? ` (${r.year})` : ''}</div>
                      <button type="button" onClick={() => void addSimilar(r)}>Hinzufuegen</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {error && <p className="error">{error}</p>}
          </div>
        )}
    </div>
  );
}
