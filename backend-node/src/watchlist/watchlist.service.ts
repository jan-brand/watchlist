import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { stringify } from 'csv-stringify/sync';
import { WatchlistItem, VALID_STATUSES } from '../entities/watchlist-item.entity.js';
import { User } from '../entities/user.entity.js';
import { TmdbService } from '../tmdb/tmdb.service.js';

export interface WatchlistItemOut {
  id: number;
  tmdb_id: number;
  media_type: string;
  title: string;
  original_title: string | null;
  year: string | null;
  overview: string | null;
  poster_url: string | null;
  providers: unknown;
  providers_checked_at: string | null;
  status: string;
  rating: number | null;
  notes: string | null;
  genres: string[];
  release_date: string | null;
  runtime_minutes: number | null;
  vote_average: number | null;
  vote_count: number | null;
  watched_season: number | null;
  watched_episode: number | null;
  is_shared: boolean;
  added_by_username: string | null;
  added_at: string;
}

@Injectable()
export class WatchlistService {
  constructor(
    @InjectRepository(WatchlistItem) private items: Repository<WatchlistItem>,
    @InjectRepository(User) private users: Repository<User>,
    private tmdb: TmdbService,
  ) {}

  toOut(item: WatchlistItem, addedByUsername: string | null = null): WatchlistItemOut {
    return {
      id: item.id,
      tmdb_id: item.tmdbId,
      media_type: item.mediaType,
      title: item.title,
      original_title: item.originalTitle,
      year: item.year,
      overview: item.overview,
      poster_url: item.posterUrl,
      providers: item.providersJson ? JSON.parse(item.providersJson) : null,
      providers_checked_at: item.providersCheckedAt ? item.providersCheckedAt.toISOString() : null,
      status: item.status || 'geplant',
      rating: item.rating,
      notes: item.notes,
      genres: item.genresJson ? JSON.parse(item.genresJson) : [],
      release_date: item.releaseDate,
      runtime_minutes: item.runtimeMinutes,
      vote_average: item.voteAverage,
      vote_count: item.voteCount,
      watched_season: item.watchedSeason,
      watched_episode: item.watchedEpisode,
      is_shared: item.isShared,
      added_by_username: item.isShared ? addedByUsername : null,
      added_at: item.addedAt.toISOString(),
    };
  }

  async resolveAddedBy(item: WatchlistItem): Promise<string | null> {
    if (!item.isShared || !item.userId) return null;
    const owner = await this.users.findOne({ where: { id: item.userId } });
    return owner?.username ?? null;
  }

  // Fetch an item and make sure the logged-in account may see/edit it:
  // either it's on the shared/family list (visible to everyone), or it
  // belongs to this account personally. Reported as 404, not 403, if it
  // belongs to someone else - don't reveal that the id exists.
  async getAccessibleOrThrow(itemId: number, userId: number): Promise<WatchlistItem> {
    const item = await this.items.findOne({ where: { id: itemId } });
    if (!item) throw new NotFoundException('Nicht gefunden.');
    if (item.isShared) return item;
    if (item.userId !== userId) throw new NotFoundException('Nicht gefunden.');
    return item;
  }

  async list(scope: 'mine' | 'shared', userId: number): Promise<WatchlistItemOut[]> {
    if (scope === 'shared') {
      const rows = await this.items.find({ where: { isShared: true }, order: { addedAt: 'DESC' } });
      const users = await this.users.find();
      const byId = new Map(users.map((u) => [u.id, u.username]));
      return rows.map((r) => this.toOut(r, r.userId ? (byId.get(r.userId) ?? null) : null));
    }
    const rows = await this.items.find({ where: { userId, isShared: false }, order: { addedAt: 'DESC' } });
    return rows.map((r) => this.toOut(r));
  }

  async publicListForUser(userId: number) {
    const rows = await this.items.find({ where: { userId, isShared: false }, order: { addedAt: 'DESC' } });
    return rows.map((item) => ({
      title: item.title,
      media_type: item.mediaType,
      year: item.year,
      poster_url: item.posterUrl,
      overview: item.overview,
      providers: item.providersJson ? JSON.parse(item.providersJson) : null,
      status: item.status || 'geplant',
      rating: item.rating,
      genres: item.genresJson ? JSON.parse(item.genresJson) : [],
      release_date: item.releaseDate,
    }));
  }

  private makeItem(userId: number, details: Awaited<ReturnType<TmdbService['getDetails']>>): WatchlistItem {
    const item = this.items.create({
      userId,
      tmdbId: details.tmdb_id,
      mediaType: details.media_type,
      title: details.title,
      originalTitle: details.original_title,
      year: details.year,
      overview: details.overview,
      posterUrl: details.poster_url,
      releaseDate: details.release_date,
      runtimeMinutes: details.runtime_minutes,
      voteAverage: details.vote_average,
      voteCount: details.vote_count,
    });
    item.genresJson = details.genres?.length ? JSON.stringify(details.genres) : null;
    return item;
  }

  async add(userId: number, username: string, tmdbId: number, mediaType: string, shared: boolean): Promise<WatchlistItemOut> {
    if (mediaType !== 'movie' && mediaType !== 'tv') {
      throw new BadRequestException("media_type muss 'movie' oder 'tv' sein.");
    }

    const where: Record<string, unknown> = { tmdbId, mediaType, isShared: shared };
    if (!shared) where.userId = userId;
    const existing = await this.items.findOne({ where });
    if (existing) {
      return this.toOut(existing, await this.resolveAddedBy(existing));
    }

    const details = await this.tmdb.getDetails(mediaType, tmdbId);
    const item = this.makeItem(userId, details);
    item.isShared = shared;

    try {
      const providers = await this.tmdb.getWatchProviders(mediaType, tmdbId);
      item.providersJson = JSON.stringify(providers);
      item.providersCheckedAt = new Date();
    } catch {
      // still save the item even if the provider lookup fails
    }

    const saved = await this.items.save(item);
    return this.toOut(saved, shared ? username : null);
  }

  async update(
    itemId: number,
    userId: number,
    updates: { status?: string; rating?: number | null; notes?: string | null; watched_season?: number | null; watched_episode?: number | null },
  ): Promise<WatchlistItemOut> {
    if (updates.status !== undefined && !VALID_STATUSES.has(updates.status)) {
      throw new BadRequestException(`status muss einer von ${[...VALID_STATUSES].sort().join(', ')} sein.`);
    }
    if (updates.rating !== undefined && updates.rating !== null && !(updates.rating >= 1 && updates.rating <= 5)) {
      throw new BadRequestException('rating muss zwischen 1 und 5 liegen (oder null).');
    }
    for (const field of ['watched_season', 'watched_episode'] as const) {
      const v = updates[field];
      if (v !== undefined && v !== null && v < 0) {
        throw new BadRequestException(`${field} darf nicht negativ sein.`);
      }
    }

    const item = await this.getAccessibleOrThrow(itemId, userId);
    if (updates.status !== undefined) item.status = updates.status;
    if (updates.rating !== undefined) item.rating = updates.rating;
    if (updates.notes !== undefined) item.notes = updates.notes;
    if (updates.watched_season !== undefined) item.watchedSeason = updates.watched_season;
    if (updates.watched_episode !== undefined) item.watchedEpisode = updates.watched_episode;

    const saved = await this.items.save(item);
    return this.toOut(saved, await this.resolveAddedBy(saved));
  }

  // Fuer "Vorschlag annehmen": legt einen neuen, eigenstaendigen Eintrag auf
  // der Watchlist des Empfaengers an (falls er den Titel nicht schon hat).
  async findExistingForUser(userId: number, tmdbId: number, mediaType: string): Promise<WatchlistItemOut | null> {
    const existing = await this.items.findOne({ where: { userId, tmdbId, mediaType, isShared: false } });
    return existing ? this.toOut(existing) : null;
  }

  // Fuer die Suche (Web + Browser-Erweiterung): ein Satz "mediaType:tmdbId"
  // Schluessel aller Titel, die bereits auf der eigenen (nicht geteilten)
  // Watchlist stehen - ein Batch-Lookup statt einer Anfrage pro Treffer,
  // damit die Suchergebnisliste direkt "Bereits hinzugefuegt" markieren
  // kann.
  async getOwnKeysForUser(userId: number): Promise<Set<string>> {
    const rows = await this.items.find({
      where: { userId, isShared: false },
      select: { tmdbId: true, mediaType: true },
    });
    return new Set(rows.map((r) => `${r.mediaType}:${r.tmdbId}`));
  }

  async createForUser(userId: number, details: Awaited<ReturnType<TmdbService['getDetails']>>): Promise<WatchlistItemOut> {
    const item = this.makeItem(userId, details);
    try {
      const providers = await this.tmdb.getWatchProviders(item.mediaType, item.tmdbId);
      item.providersJson = JSON.stringify(providers);
      item.providersCheckedAt = new Date();
    } catch {
      // still save the item even if the provider lookup fails
    }
    const saved = await this.items.save(item);
    return this.toOut(saved);
  }

  async remove(itemId: number, userId: number): Promise<void> {
    const item = await this.getAccessibleOrThrow(itemId, userId);
    await this.items.remove(item);
  }

  async refreshProviders(itemId: number, userId: number): Promise<WatchlistItemOut> {
    const item = await this.getAccessibleOrThrow(itemId, userId);

    const providers = await this.tmdb.getWatchProviders(item.mediaType, item.tmdbId);
    item.providersJson = JSON.stringify(providers);
    item.providersCheckedAt = new Date();

    try {
      const details = await this.tmdb.getDetails(item.mediaType, item.tmdbId);
      item.genresJson = details.genres?.length ? JSON.stringify(details.genres) : null;
      item.releaseDate = details.release_date;
      item.runtimeMinutes = details.runtime_minutes;
      item.voteAverage = details.vote_average;
      item.voteCount = details.vote_count;
    } catch {
      // keep whatever genres/release_date/runtime we already had cached
    }

    const saved = await this.items.save(item);
    return this.toOut(saved, await this.resolveAddedBy(saved));
  }

  async export(format: 'json' | 'csv', scope: 'mine' | 'shared', userId: number): Promise<{ content: string; contentType: string; filename: string }> {
    const where: Record<string, unknown> = { isShared: scope === 'shared' };
    if (scope === 'mine') where.userId = userId;
    const rows = await this.items.find({ where, order: { addedAt: 'DESC' } });

    let usernameById = new Map<number, string>();
    if (scope === 'shared') {
      const users = await this.users.find();
      usernameById = new Map(users.map((u) => [u.id, u.username]));
    }
    const out = rows.map((r) => this.toOut(r, r.userId ? (usernameById.get(r.userId) ?? null) : null));

    if (format === 'json') {
      return { content: JSON.stringify(out, null, 2), contentType: 'application/json', filename: 'watchlist.json' };
    }

    const fieldnames = [
      'id', 'tmdb_id', 'media_type', 'title', 'original_title', 'year',
      'status', 'rating', 'notes', 'genres', 'release_date', 'runtime_minutes',
      'watched_season', 'watched_episode', 'added_by_username', 'added_at',
    ];
    const rowsForCsv = out.map((r) => ({ ...r, genres: (r.genres || []).join(', ') }));
    const csv = stringify(rowsForCsv, { header: true, columns: fieldnames });
    return { content: csv, contentType: 'text/csv', filename: 'watchlist.csv' };
  }
}
