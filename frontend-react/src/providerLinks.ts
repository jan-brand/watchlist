import type { WatchProviders } from './api';

export function subscriptionProviderNames(p: WatchProviders | null): string[] {
  if (!p) return [];
  const names = [...(p.flatrate ?? []), ...(p.free ?? []), ...(p.ads ?? [])].map((x) => x.name);
  return [...new Set(names)];
}

export function purchaseProviderNames(p: WatchProviders | null): string[] {
  if (!p) return [];
  const names = [...(p.rent ?? []), ...(p.buy ?? [])].map((x) => x.name);
  return [...new Set(names)];
}

// Verlinkt einen Anbieter-Badge direkt zur Such-/Titelseite des jeweiligen
// Streaming-Diensts (portiert aus der alten statischen App). Teilstring-
// Abgleich, weil TMDb Anbieternamen oft mit Zusatz liefert (z.B. "HBO Max
// Amazon Channel"). Unbekannte Anbieter landen in einer Google-Suche.
export function providerSearchUrl(providerName: string, title: string, year: string | null): string {
  const titleQuery = `${title}${year ? ` ${year}` : ''}`;
  const q = encodeURIComponent(titleQuery);
  const name = providerName.toLowerCase();
  if (name.includes('amazon')) return `https://www.amazon.de/gp/video/search?phrase=${q}`;
  if (name.includes('netflix')) return `https://www.netflix.com/search?q=${q}`;
  if (name.includes('disney')) return `https://www.disneyplus.com/search/${q}`;
  if (name.includes('max') || name.includes('hbo')) return `https://www.max.com/search?q=${q}`;
  if (name.includes('paramount')) return `https://www.paramountplus.com/search?q=${q}`;
  if (name.includes('apple')) return `https://tv.apple.com/search/${q}`;
  if (name.includes('joyn')) return `https://www.joyn.de/search?q=${q}`;
  if (name.includes('pluto')) return `https://pluto.tv/de/search/details?q=${q}`;
  if (name.includes('sky') || name.includes('wow')) return `https://www.wowtv.de/suche?q=${q}`;
  if (name.includes('rtl')) return `https://www.rtlplus.com/suche?q=${q}`;
  return `https://www.google.com/search?q=${encodeURIComponent(`${titleQuery} ${providerName} stream`)}`;
}

export function googleSearchUrl(title: string, year: string | null): string {
  const titleQuery = `${title}${year ? ` (${year})` : ''}`;
  return `https://www.google.com/search?q=${encodeURIComponent(titleQuery)}`;
}
