import { useEffect, useState } from 'react';
import { api, type Suggestion } from '../api';
import { ProviderBadges } from './ProviderBadges';

export function SuggestionsInbox({ onCountChange }: { onCountChange?: (count: number) => void }) {
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [subscribedProviders, setSubscribedProviders] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  function load() {
    api
      .listSuggestions()
      .then((rows) => {
        setSuggestions(rows);
        onCountChange?.(rows.length);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Laden fehlgeschlagen.'));
  }

  useEffect(() => {
    load();
    api.getSubscribedProviders().then((s) => setSubscribedProviders(s.subscribed)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function accept(id: number) {
    setBusyId(id);
    try {
      await api.acceptSuggestion(id);
      setSuggestions((prev) => {
        const next = prev ? prev.filter((s) => s.id !== id) : prev;
        onCountChange?.(next?.length ?? 0);
        return next;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Annehmen fehlgeschlagen.');
    } finally {
      setBusyId(null);
    }
  }

  async function dismiss(id: number) {
    setBusyId(id);
    try {
      await api.dismissSuggestion(id);
      setSuggestions((prev) => {
        const next = prev ? prev.filter((s) => s.id !== id) : prev;
        onCountChange?.(next?.length ?? 0);
        return next;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ablehnen fehlgeschlagen.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="suggestions-inbox">
      <h1>Vorschläge</h1>
      <p>Titel, die dir andere Konten auf diesem Server empfohlen haben.</p>

      {error && <p className="error">{error}</p>}

      {suggestions && suggestions.length === 0 && <p className="empty-state">Gerade keine offenen Vorschläge.</p>}

      <div className="grid">
        {suggestions?.map((s) => (
          <div className="card search-result" key={s.id}>
            {s.poster_url ? (
              <img className="poster" src={s.poster_url} alt="" />
            ) : (
              <div className="poster-placeholder" aria-hidden="true">{s.media_type === 'movie' ? '\u{1F3AC}' : '\u{1F4FA}'}</div>
            )}
            <div className="card-body">
              <div className="title">{s.title}{s.year ? ` (${s.year})` : ''}</div>
              <div className="meta">
                <span>von {s.from_username}</span>
              </div>
              <ProviderBadges
                providers={s.providers}
                title={s.title}
                year={s.year}
                subscribedProviders={subscribedProviders}
              />
              <div className="detail-actions">
                <button type="button" disabled={busyId === s.id} onClick={() => void accept(s.id)}>
                  Zur Popcornliste hinzufuegen
                </button>
                <button type="button" className="remove" disabled={busyId === s.id} onClick={() => void dismiss(s.id)}>
                  Ablehnen
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
