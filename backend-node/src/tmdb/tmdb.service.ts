import { Injectable } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';

const TMDB_API_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w342';

export class TMDbError extends Error {}

export interface SearchResult {
  tmdb_id: number;
  media_type: 'movie' | 'tv';
  title: string;
  original_title: string | null;
  year: string | null;
  overview: string | null;
  poster_url: string | null;
  // Vom Controller nachtraeglich angereichert (steht schon auf der eigenen
  // Watchlist?) - der TMDb-Client selbst kennt den eingeloggten User nicht.
  in_watchlist?: boolean;
}

export interface WatchProviders {
  region: string;
  available: boolean;
  link?: string;
  flatrate?: { name: string; logo_url: string | null }[];
  rent?: { name: string; logo_url: string | null }[];
  buy?: { name: string; logo_url: string | null }[];
  free?: { name: string; logo_url: string | null }[];
  ads?: { name: string; logo_url: string | null }[];
}

export interface Details extends SearchResult {
  genres: string[];
  release_date: string | null;
  runtime_minutes: number | null;
  vote_average: number | null;
  vote_count: number | null;
}

@Injectable()
export class TmdbService {
  private apiKey = process.env.TMDB_API_KEY ?? '';
  defaultRegion = process.env.TMDB_REGION ?? 'DE';

  private client(): AxiosInstance {
    if (!this.apiKey) {
      throw new TMDbError(
        'TMDB_API_KEY ist nicht gesetzt. Siehe README fuer die kostenlose Registrierung auf themoviedb.org.',
      );
    }
    return axios.create({
      baseURL: TMDB_API_BASE,
      params: { api_key: this.apiKey, language: 'de-DE' },
      timeout: 10_000,
    });
  }

  private posterUrl(posterPath: string | null | undefined): string | null {
    return posterPath ? `${TMDB_IMAGE_BASE}${posterPath}` : null;
  }

  private async get(path: string, params?: Record<string, unknown>): Promise<any> {
    try {
      const res = await this.client().get(path, { params });
      return res.data;
    } catch (e: any) {
      const status = e?.response?.status;
      if (status === 401) throw new TMDbError('TMDb hat den API-Key abgelehnt (401). Pruefe TMDB_API_KEY.');
      if (status === 404) throw new TMDbError('TMDb: Titel nicht gefunden (404).');
      if (e instanceof TMDbError) throw e;
      throw new TMDbError(`TMDb war nicht erreichbar oder antwortete mit einem Fehler: ${e?.message ?? e}`);
    }
  }

  async searchMulti(query: string): Promise<SearchResult[]> {
    const data = await this.get('/search/multi', { query, include_adult: 'false' });
    const results: SearchResult[] = [];
    for (const item of data.results ?? []) {
      if (item.media_type !== 'movie' && item.media_type !== 'tv') continue;
      const date = item.release_date || item.first_air_date || '';
      results.push({
        tmdb_id: item.id,
        media_type: item.media_type,
        title: item.title ?? item.name,
        original_title: item.original_title ?? item.original_name ?? null,
        year: date ? date.slice(0, 4) : null,
        overview: item.overview ?? null,
        poster_url: this.posterUrl(item.poster_path),
      });
    }
    return results;
  }

  private extractRegion(data: any, region: string): WatchProviders {
    const regionData = data?.results?.[region];
    if (!regionData) return { region, available: false };

    const providers = (key: string) =>
      (regionData[key] ?? []).map((p: any) => ({
        name: p.provider_name,
        logo_url: this.posterUrl(p.logo_path),
      }));

    return {
      region,
      available: true,
      link: regionData.link,
      flatrate: providers('flatrate'),
      rent: providers('rent'),
      buy: providers('buy'),
      free: providers('free'),
      ads: providers('ads'),
    };
  }

  async getWatchProviders(mediaType: string, tmdbId: number, region?: string): Promise<WatchProviders> {
    const r = (region ?? this.defaultRegion).toUpperCase();
    const path = mediaType === 'movie' ? `/movie/${tmdbId}/watch/providers` : `/tv/${tmdbId}/watch/providers`;
    const data = await this.get(path);
    return this.extractRegion(data, r);
  }

  async getWatchProvidersMulti(
    mediaType: string,
    tmdbId: number,
    regions: string[],
  ): Promise<Record<string, WatchProviders>> {
    const path = mediaType === 'movie' ? `/movie/${tmdbId}/watch/providers` : `/tv/${tmdbId}/watch/providers`;
    const data = await this.get(path);
    const out: Record<string, WatchProviders> = {};
    for (const region of regions) out[region] = this.extractRegion(data, region);
    return out;
  }

  async getDetails(mediaType: string, tmdbId: number): Promise<Details> {
    const path = mediaType === 'movie' ? `/movie/${tmdbId}` : `/tv/${tmdbId}`;
    const item = await this.get(path);
    const date = item.release_date || item.first_air_date || '';

    let runtimeMinutes: number | null = null;
    if (mediaType === 'movie') {
      runtimeMinutes = item.runtime ?? null;
    } else {
      const times = item.episode_run_time ?? [];
      runtimeMinutes = times.length ? times[0] : null;
    }

    return {
      tmdb_id: item.id,
      media_type: mediaType as 'movie' | 'tv',
      title: item.title ?? item.name,
      original_title: item.original_title ?? item.original_name ?? null,
      year: date ? date.slice(0, 4) : null,
      overview: item.overview ?? null,
      poster_url: this.posterUrl(item.poster_path),
      genres: (item.genres ?? []).map((g: any) => g.name).filter(Boolean),
      release_date: date || null,
      runtime_minutes: runtimeMinutes,
      vote_average: typeof item.vote_average === 'number' && item.vote_average > 0 ? item.vote_average : null,
      vote_count: typeof item.vote_count === 'number' ? item.vote_count : null,
    };
  }

  async getTrailerKey(mediaType: string, tmdbId: number): Promise<string | null> {
    const path = mediaType === 'movie' ? `/movie/${tmdbId}/videos` : `/tv/${tmdbId}/videos`;
    const data = await this.get(path);
    const videos = (data.results ?? []).filter((v: any) => v.site === 'YouTube');
    if (!videos.length) return null;

    const rank = (v: any) => {
      if (v.type === 'Trailer' && v.official) return 0;
      if (v.type === 'Trailer') return 1;
      if (v.type === 'Teaser') return 2;
      return 3;
    };
    videos.sort((a: any, b: any) => rank(a) - rank(b));
    return videos[0]?.key ?? null;
  }

  async getRecommendations(mediaType: string, tmdbId: number): Promise<SearchResult[]> {
    const path = mediaType === 'movie' ? `/movie/${tmdbId}/recommendations` : `/tv/${tmdbId}/recommendations`;
    const data = await this.get(path);
    const results: SearchResult[] = [];
    for (const item of data.results ?? []) {
      const date = item.release_date || item.first_air_date || '';
      results.push({
        tmdb_id: item.id,
        media_type: mediaType as 'movie' | 'tv',
        title: item.title ?? item.name,
        original_title: item.original_title ?? item.original_name ?? null,
        year: date ? date.slice(0, 4) : null,
        overview: item.overview ?? null,
        poster_url: this.posterUrl(item.poster_path),
      });
    }
    return results;
  }
}
