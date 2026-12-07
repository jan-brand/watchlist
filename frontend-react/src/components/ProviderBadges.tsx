import { useState } from 'react';
import type { WatchProviders } from '../api';
import { providerSearchUrl, purchaseProviderNames, subscriptionProviderNames } from '../providerLinks';

const MAX_VISIBLE_PROVIDERS = 4;

// Anbieter-Badges fuer einen Titel: nur die eigenen abonnierten Dienste,
// die ihn fuehren - oder, falls keiner davon ihn hat, alle verfuegbaren
// Dienste (Abo + Kauf/Leihe), damit trotzdem ersichtlich bleibt, wo man ihn
// sonst bekommen koennte. Maximal 4 auf einmal, der Rest hinter "+N weitere".
// Geteilt zwischen der Watchlist-Karte und dem Vorschlaege-Posteingang.
export function ProviderBadges({
  providers,
  title,
  year,
  subscribedProviders,
}: {
  providers: WatchProviders | null;
  title: string;
  year: string | null;
  subscribedProviders: string[];
}) {
  const [showAll, setShowAll] = useState(false);

  const subscriptionNames = subscriptionProviderNames(providers);
  const purchaseNames = purchaseProviderNames(providers);
  const availableNames = [...new Set([...subscriptionNames, ...purchaseNames])];
  const subscribedHere = availableNames.filter((name) => subscribedProviders.includes(name));
  const providerNamesToShow = subscribedHere.length > 0 ? subscribedHere : availableNames;
  const visible = showAll ? providerNamesToShow : providerNamesToShow.slice(0, MAX_VISIBLE_PROVIDERS);
  const hiddenCount = providerNamesToShow.length - visible.length;

  return (
    <div className="provider-badges">
      {availableNames.length === 0 && <span className="badge none">Nicht verfuegbar</span>}
      {availableNames.length > 0 && subscribedHere.length === 0 && (
        <span className="badge none">Kein eigenes Abo deckt ihn ab</span>
      )}
      {visible.map((name) => (
        <a
          key={name}
          className={`badge ${subscribedProviders.includes(name) ? 'subscribed' : 'flatrate'}`}
          href={providerSearchUrl(name, title, year)}
          target="_blank"
          rel="noopener"
          title={`${name} oeffnen und nach "${title}" suchen`}
        >
          {name}
        </a>
      ))}
      {hiddenCount > 0 && (
        <button type="button" className="badge more" onClick={() => setShowAll(true)}>
          +{hiddenCount} weitere
        </button>
      )}
      {showAll && providerNamesToShow.length > MAX_VISIBLE_PROVIDERS && (
        <button type="button" className="badge more" onClick={() => setShowAll(false)}>
          weniger anzeigen
        </button>
      )}
    </div>
  );
}
