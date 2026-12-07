import { useEffect, useMemo, useState } from 'react';
import { api, type Status, type WatchlistItem } from '../api';

const DURATION_OPTIONS: { label: string; maxMinutes: number | null }[] = [
  { label: 'Alle', maxMinutes: null },
  { label: 'Bis 30 Min', maxMinutes: 30 },
  { label: 'Bis 1 Std', maxMinutes: 60 },
  { label: 'Bis 2 Std', maxMinutes: 120 },
  { label: 'Bis 3 Std', maxMinutes: 180 },
  { label: 'Bis 4 Std', maxMinutes: 240 },
  { label: 'Bis 5 Std', maxMinutes: 300 },
];

function availableOnSubscribed(item: WatchlistItem, subscribedProviders: string[]): boolean {
  if (!item.providers || item.providers.available === false) return false;
  const all = [...(item.providers.flatrate ?? []), ...(item.providers.free ?? []), ...(item.providers.ads ?? [])];
  return all.some((p) => subscribedProviders.includes(p.name));
}

export function RandomPicker() {
  const [items, setItems] = useState<WatchlistItem[] | null>(null);
  const [mediaFilter, setMediaFilter] = useState<'all' | 'movie' | 'tv'>('all');
  const [genreFilter, setGenreFilter] = useState<string | null>(null);
  const [durationFilter, setDurationFilter] = useState<number | null>(null);
  const [onlySubscribed, setOnlySubscribed] = useState(true);
  const [subscribedProviders, setSubscribedProviders] = useState<string[]>([]);
  const [pick, setPick] = useState<WatchlistItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listWatchlist('mine').then(setItems).catch((e) => setError(e instanceof Error ? e.message : 'Laden fehlgeschlagen.'));
    api.getSubscribedProviders().then((s) => setSubscribedProviders(s.subscribed)).catch(() => {});
  }, []);

  const genres = useMemo(() => {
    if (!items) return [];
    const set = new Set<string>();
    items.forEach((i) => i.genres.forEach((g) => set.add(g)));
    return [...set].sort((a, b) => a.localeCompare(b, 'de'));
  }, [items]);

  const candidates = useMemo(() => {
    if (!items) return [];
    return items.filter((i) => {
      if (i.status !== ('geplant' satisfies Status)) return false;
      if (mediaFilter !== 'all' && i.media_type !== mediaFilter) return false;
      if (genreFilter && !i.genres.includes(genreFilter)) return false;
      // Eintraege ohne bekannte Dauer (z.B. noch nie aktualisiert) nicht
      // ausschliessen, sonst verschwindet bei vielen Alt-Eintraegen fast alles.
      if (durationFilter && i.runtime_minutes && i.runtime_minutes > durationFilter) return false;
      // Ohne hinterlegte Abo-Dienste waere dieser Filter immer leer - dann
      // lieber nicht einschraenken, statt den Picker leer wirken zu lassen.
      if (onlySubscribed && subscribedProviders.length > 0 && !availableOnSubscribed(i, subscribedProviders)) return false;
      return true;
    });
  }, [items, mediaFilter, genreFilter, durationFilter, onlySubscribed, subscribedProviders]);

  function pickRandom() {
    if (candidates.length === 0) {
      setPick(null);
      return;
    }
    setPick(candidates[Math.floor(Math.random() * candidates.length)]);
  }

  async function markWatching() {
    if (!pick) return;
    const updated = await api.updateItem(pick.id, { status: 'schaue' });
    setItems((prev) => (prev ? prev.map((i) => (i.id === updated.id ? updated : i)) : prev));
    setPick(updated);
  }

  return (
    <div className="random-picker">
      <h1>Was soll ich schauen?</h1>
      <p>Zieht einen zufaelligen Vorschlag aus allem, was bei dir noch als "Geplant" markiert ist.</p>

      <div className="filter-row">
        <div className="status-filter">
          <button type="button" className={mediaFilter === 'all' ? 'active' : ''} onClick={() => setMediaFilter('all')}>Alle</button>
          <button type="button" className={mediaFilter === 'movie' ? 'active' : ''} onClick={() => setMediaFilter('movie')}>Filme</button>
          <button type="button" className={mediaFilter === 'tv' ? 'active' : ''} onClick={() => setMediaFilter('tv')}>Serien</button>
        </div>
      </div>

      <div className="filter-row">
        <div className="status-filter">
          {DURATION_OPTIONS.map((opt) => (
            <button
              key={opt.label}
              type="button"
              className={durationFilter === opt.maxMinutes ? 'active' : ''}
              onClick={() => setDurationFilter(opt.maxMinutes)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="filter-row">
        <div className="status-filter">
          <button type="button" className={!onlySubscribed ? 'active' : ''} onClick={() => setOnlySubscribed(false)}>Alle</button>
          <button type="button" className={onlySubscribed ? 'active' : ''} onClick={() => setOnlySubscribed(true)}>
            Nur bei meinen Abos
          </button>
        </div>
      </div>

      {genres.length > 0 && (
        <div className="genre-chips">
          <button type="button" className={genreFilter === null ? 'active' : ''} onClick={() => setGenreFilter(null)}>Alle Genres</button>
          {genres.map((g) => (
            <button key={g} type="button" className={genreFilter === g ? 'active' : ''} onClick={() => setGenreFilter(g)}>{g}</button>
          ))}
        </div>
      )}

      {error && <p className="error">{error}</p>}

      <button type="button" className="random-cta" onClick={pickRandom} disabled={candidates.length === 0}>
        {'\u{1F3B2}'} Vorschlag ziehen
      </button>

      {items && candidates.length === 0 && (
        <p className="empty-state">Nichts Passendes gefunden - alles schon gesehen, oder Filter zu eng?</p>
      )}

      {pick && (
        <div className="pick-result">
          {pick.poster_url ? (
            <img className="poster" src={pick.poster_url} alt="" />
          ) : (
            <div className="poster-placeholder" aria-hidden="true">{pick.media_type === 'movie' ? '\u{1F3AC}' : '\u{1F4FA}'}</div>
          )}
          <div className="card-body">
            <div className="title">{pick.title}{pick.year ? ` (${pick.year})` : ''}</div>
            {pick.overview && <p className="overview">{pick.overview}</p>}
            {pick.genres.length > 0 && <div className="genres">{pick.genres.join(' · ')}</div>}
            <div className="detail-actions">
              <button type="button" onClick={pickRandom}>Nochmal</button>
              <button type="button" onClick={() => void markWatching()}>Schaue ich jetzt</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
