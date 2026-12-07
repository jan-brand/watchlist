import { useState } from 'react';
import { api, type CommonRegionProviders, type SearchResult, type Status, type WatchProviders, type WatchlistItem } from '../api';
import { StarRating } from './StarRating';
import { providerSearchUrl, googleSearchUrl } from '../providerLinks';

const MAX_VISIBLE_PROVIDERS = 4;

const STATUSES: Status[] = ['geplant', 'schaue', 'fertig'];
const STATUS_LABEL: Record<Status, string> = {
  geplant: 'Geplant',
  schaue: 'Schaue',
  fertig: 'Fertig',
};

function subscriptionProviderNames(p: WatchProviders | null): string[] {
  if (!p) return [];
  const names = [...(p.flatrate ?? []), ...(p.free ?? []), ...(p.ads ?? [])].map((x) => x.name);
  return [...new Set(names)];
}

function purchaseProviderNames(p: WatchProviders | null): string[] {
  if (!p) return [];
  const names = [...(p.rent ?? []), ...(p.buy ?? [])].map((x) => x.name);
  return [...new Set(names)];
}

function releaseHint(item: WatchlistItem): string | null {
  if (!item.release_date) return null;
  const release = new Date(item.release_date);
  if (Number.isNaN(release.getTime()) || release <= new Date()) return null;
  return `Erscheint am ${release.toLocaleDateString('de-DE')}`;
}

function durationText(item: WatchlistItem): string | null {
  if (!item.runtime_minutes) return null;
  if (item.media_type === 'tv') return `~${item.runtime_minutes} Min/Episode`;
  const h = Math.floor(item.runtime_minutes / 60);
  const m = item.runtime_minutes % 60;
  if (h === 0) return `${m} Min`;
  return m === 0 ? `${h} Std` : `${h} Std ${m} Min`;
}

export function ItemCard({
  item,
  onChange,
  onRemove,
  subscribedProviders,
  otherUsers = [],
}: {
  item: WatchlistItem;
  onChange: (updated: WatchlistItem) => void;
  onRemove: (id: number) => void;
  subscribedProviders: string[];
  otherUsers?: string[];
}) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState(item.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [trailerKey, setTrailerKey] = useState<string | null | undefined>(undefined);
  const [similar, setSimilar] = useState<SearchResult[] | null>(null);
  const [regionResults, setRegionResults] = useState<CommonRegionProviders[] | null>(null);
  const [regionCode, setRegionCode] = useState('');
  const [singleRegionResult, setSingleRegionResult] = useState<WatchProviders | null>(null);
  const [showAllProviders, setShowAllProviders] = useState(false);
  const [suggestTarget, setSuggestTarget] = useState(otherUsers[0] ?? '');
  const [suggestStatus, setSuggestStatus] = useState<{ text: string; ok: boolean } | null>(null);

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

  async function stepSeason(delta: number) {
    await saveEpisodeProgress(Math.max(0, (item.watched_season ?? 0) + delta), item.watched_episode);
  }

  async function stepEpisode(delta: number) {
    await saveEpisodeProgress(item.watched_season, Math.max(0, (item.watched_episode ?? 0) + delta));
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

  async function suggestToUser() {
    if (!suggestTarget) return;
    setSuggestStatus(null);
    try {
      const res = await api.suggest(item.id, suggestTarget);
      setSuggestStatus({
        text: res.already_suggested ? `${suggestTarget} hat diesen Titel schon offen.` : `An ${suggestTarget} vorgeschlagen.`,
        ok: true,
      });
    } catch (e) {
      setSuggestStatus({ text: e instanceof Error ? e.message : 'Vorschlagen fehlgeschlagen.', ok: false });
    }
  }

  async function checkSingleRegion() {
    const code = regionCode.trim().toUpperCase();
    if (code.length !== 2) {
      setError("Laendercode muss aus 2 Buchstaben bestehen, z.B. 'US'.");
      return;
    }
    setError(null);
    try {
      setSingleRegionResult(await api.providersForRegion(item.id, code));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verfuegbarkeit konnte nicht geprueft werden.');
    }
  }

  const subscriptionNames = subscriptionProviderNames(item.providers);
  const purchaseNames = purchaseProviderNames(item.providers);
  const upcoming = releaseHint(item);

  // Alle Dienste, bei denen der Titel ueberhaupt verfuegbar ist (Abo oder
  // Kauf/Leihe). Wenn der Nutzer bei mindestens einem davon abonniert ist,
  // nur die zeigen - sonst (kein eigenes Abo deckt ihn ab) alle zeigen,
  // damit trotzdem ersichtlich ist, wo man ihn bekommen koennte.
  const availableNames = [...new Set([...subscriptionNames, ...purchaseNames])];
  const subscribedHere = availableNames.filter((name) => subscribedProviders.includes(name));
  const providerNamesToShow = subscribedHere.length > 0 ? subscribedHere : availableNames;
  const visibleProviderNames = showAllProviders ? providerNamesToShow : providerNamesToShow.slice(0, MAX_VISIBLE_PROVIDERS);
  const hiddenProviderCount = providerNamesToShow.length - visibleProviderNames.length;

  return (
    <div className="card">
      <div className="card-main">
        {item.poster_url ? (
          <img className="poster" src={item.poster_url} alt="" loading="lazy" />
        ) : (
          <div className="poster-placeholder" aria-hidden="true">{item.media_type === 'movie' ? '\u{1F3AC}' : '\u{1F4FA}'}</div>
        )}
        <div className="card-body">
        <a
          className="title"
          href={googleSearchUrl(item.title, item.year)}
          target="_blank"
          rel="noopener"
          title={`Bei Google nach "${item.title}" suchen`}
        >
          {item.title}{item.year ? ` (${item.year})` : ''}
        </a>
        <div className="meta">
          <span>
            {item.media_type === 'movie' ? 'Film' : 'Serie'}
            {durationText(item) ? ` · ${durationText(item)}` : ''}
            {item.added_by_username ? ` · von ${item.added_by_username}` : ''}
          </span>
          {item.vote_average != null && (
            <span
              className="tmdb-rating"
              title={item.vote_count ? `TMDb-Bewertung aus ${item.vote_count} Stimmen` : 'TMDb-Bewertung'}
            >
              ★ {item.vote_average.toFixed(1)}
            </span>
          )}
        </div>
        {upcoming && <div className="release-hint">{upcoming}</div>}

        <div className="provider-badges">
          {availableNames.length === 0 && (
            <span className="badge none">Nicht verfuegbar</span>
          )}
          {availableNames.length > 0 && subscribedHere.length === 0 && (
            <span className="badge none">Kein eigenes Abo deckt ihn ab</span>
          )}
          {visibleProviderNames.map((name) => (
            <a
              key={name}
              className={`badge ${subscribedProviders.includes(name) ? 'subscribed' : 'flatrate'}`}
              href={providerSearchUrl(name, item.title, item.year)}
              target="_blank"
              rel="noopener"
              title={`${name} oeffnen und nach "${item.title}" suchen`}
            >
              {name}
            </a>
          ))}
          {hiddenProviderCount > 0 && (
            <button type="button" className="badge more" onClick={() => setShowAllProviders(true)}>
              +{hiddenProviderCount} weitere
            </button>
          )}
          {showAllProviders && providerNamesToShow.length > MAX_VISIBLE_PROVIDERS && (
            <button type="button" className="badge more" onClick={() => setShowAllProviders(false)}>
              weniger anzeigen
            </button>
          )}
        </div>

        <div className="status-row">
          {STATUSES.map((s) => (
            <button key={s} type="button" className={s === item.status ? 'active' : ''} onClick={() => void setStatus(s)}>
              {STATUS_LABEL[s]}
            </button>
          ))}
        </div>

        <StarRating value={item.rating} onChange={(r) => void setRating(r)} />

        <button type="button" className="toggle-details" onClick={() => setOpen((v) => !v)}>
          {open ? 'Details ausblenden' : 'Details'}
        </button>
        </div>
      </div>

      {item.media_type === 'tv' && (
        <div className="episode-row">
          <span className="episode-row-label">Zuletzt geschaut</span>
          <div className="stepper">
            <span className="stepper-unit">Staffel</span>
            <button type="button" className="stepper-btn" aria-label="Staffel verringern" onClick={() => void stepSeason(-1)}>
              −
            </button>
            <span className="stepper-value">{item.watched_season ?? '–'}</span>
            <button type="button" className="stepper-btn" aria-label="Staffel erhoehen" onClick={() => void stepSeason(1)}>
              +
            </button>
          </div>
          <div className="stepper">
            <span className="stepper-unit">Folge</span>
            <button type="button" className="stepper-btn" aria-label="Folge verringern" onClick={() => void stepEpisode(-1)}>
              −
            </button>
            <span className="stepper-value">{item.watched_episode ?? '–'}</span>
            <button type="button" className="stepper-btn" aria-label="Folge erhoehen" onClick={() => void stepEpisode(1)}>
              +
            </button>
          </div>
        </div>
      )}

        {open && (
          <div className="details">
            {item.overview && <p className="overview">{item.overview}</p>}
            {item.genres.length > 0 && <div className="genres">{item.genres.join(' · ')}</div>}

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

            {otherUsers.length > 0 && (
              <div className="suggest-row">
                <select value={suggestTarget} onChange={(e) => setSuggestTarget(e.target.value)} aria-label="Vorschlagen an">
                  {otherUsers.map((u) => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
                <button type="button" onClick={() => void suggestToUser()}>Vorschlagen</button>
                {suggestStatus && (
                  <span className={suggestStatus.ok ? 'saved-hint' : 'error'}>{suggestStatus.text}</span>
                )}
              </div>
            )}

            <div className="region-search">
              <input
                type="text"
                placeholder="z.B. US"
                maxLength={2}
                value={regionCode}
                onChange={(e) => setRegionCode(e.target.value)}
                aria-label="Laendercode"
              />
              <button type="button" onClick={() => void checkSingleRegion()}>Andere Region pruefen</button>
            </div>
            {singleRegionResult && (
              <p className="region-results-single">
                {singleRegionResult.available === false
                  ? 'In dieser Region nicht verfuegbar.'
                  : [...(singleRegionResult.flatrate ?? []), ...(singleRegionResult.free ?? []), ...(singleRegionResult.ads ?? []), ...(singleRegionResult.rent ?? []), ...(singleRegionResult.buy ?? [])]
                      .map((p) => p.name)
                      .filter((v, i, arr) => arr.indexOf(v) === i)
                      .join(', ') || 'Keine Anbieter gefunden.'}
              </p>
            )}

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
                  const names = [...(r.flatrate ?? []), ...(r.free ?? []), ...(r.ads ?? []), ...(r.rent ?? []), ...(r.buy ?? [])].map((x) => x.name);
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
