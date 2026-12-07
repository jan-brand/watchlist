import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Suggestion, SUGGESTION_ACCEPTED, SUGGESTION_DISMISSED, SUGGESTION_PENDING } from '../entities/suggestion.entity.js';
import { User } from '../entities/user.entity.js';
import { WatchlistService, type WatchlistItemOut } from '../watchlist/watchlist.service.js';
import { TmdbService, TMDbError, type WatchProviders } from '../tmdb/tmdb.service.js';

export interface SuggestionOut {
  id: number;
  tmdb_id: number;
  media_type: string;
  title: string;
  year: string | null;
  poster_url: string | null;
  from_username: string;
  created_at: string;
  providers: WatchProviders | null;
}

@Injectable()
export class SuggestionsService {
  constructor(
    @InjectRepository(Suggestion) private suggestions: Repository<Suggestion>,
    @InjectRepository(User) private users: Repository<User>,
    private watchlist: WatchlistService,
    private tmdb: TmdbService,
  ) {}

  // Andere Konten auf diesem Server, fuer die "Vorschlagen an..."-Auswahl.
  // Nur Benutzernamen - sonst wird ueber ein anderes Konto nichts preisgegeben.
  async listOtherUsers(currentUserId: number): Promise<{ username: string }[]> {
    const users = await this.users.find();
    return users.filter((u) => u.id !== currentUserId).map((u) => ({ username: u.username }));
  }

  async suggest(
    fromUserId: number,
    item: { tmdbId: number; mediaType: string; title: string; year: string | null; posterUrl: string | null },
    toUsername: string,
  ): Promise<{ ok: true; already_suggested?: boolean }> {
    const target = await this.users.findOne({ where: { username: toUsername } });
    if (!target) throw new NotFoundException('Konto nicht gefunden.');
    if (target.id === fromUserId) {
      throw new BadRequestException('Kann nicht an das eigene Konto vorgeschlagen werden.');
    }

    const existing = await this.suggestions.findOne({
      where: { toUserId: target.id, tmdbId: item.tmdbId, mediaType: item.mediaType, status: SUGGESTION_PENDING },
    });
    if (existing) return { ok: true, already_suggested: true };

    const suggestion = this.suggestions.create({
      tmdbId: item.tmdbId,
      mediaType: item.mediaType,
      title: item.title,
      year: item.year,
      posterUrl: item.posterUrl,
      fromUserId,
      toUserId: target.id,
    });
    await this.suggestions.save(suggestion);
    return { ok: true };
  }

  async list(toUserId: number): Promise<SuggestionOut[]> {
    const rows = await this.suggestions.find({
      where: { toUserId, status: SUGGESTION_PENDING },
      order: { createdAt: 'DESC' },
    });
    const senders = await this.users.find();
    const usernameById = new Map(senders.map((u) => [u.id, u.username]));

    // Live abfragen statt zu cachen: ein Vorschlag ist per Definition kurz-
    // lebig (wird angenommen/abgelehnt, nicht dauerhaft gelistet), da lohnt
    // sich kein eigener providersJson-Snapshot wie bei WatchlistItem.
    const providersById = new Map<number, WatchProviders | null>();
    await Promise.all(
      rows.map(async (s) => {
        try {
          providersById.set(s.id, await this.tmdb.getWatchProviders(s.mediaType, s.tmdbId));
        } catch {
          providersById.set(s.id, null);
        }
      }),
    );

    return rows.map((s) => ({
      id: s.id,
      tmdb_id: s.tmdbId,
      media_type: s.mediaType,
      title: s.title,
      year: s.year,
      poster_url: s.posterUrl,
      from_username: usernameById.get(s.fromUserId) ?? '?',
      created_at: s.createdAt.toISOString(),
      providers: providersById.get(s.id) ?? null,
    }));
  }

  private async getPendingOrThrow(suggestionId: number, toUserId: number): Promise<Suggestion> {
    const suggestion = await this.suggestions.findOne({ where: { id: suggestionId } });
    if (!suggestion || suggestion.toUserId !== toUserId) {
      throw new NotFoundException('Vorschlag nicht gefunden.');
    }
    return suggestion;
  }

  async accept(suggestionId: number, toUserId: number): Promise<WatchlistItemOut> {
    const suggestion = await this.getPendingOrThrow(suggestionId, toUserId);
    if (suggestion.status !== SUGGESTION_PENDING) {
      throw new NotFoundException('Vorschlag nicht gefunden.');
    }

    const existing = await this.watchlist.findExistingForUser(toUserId, suggestion.tmdbId, suggestion.mediaType);
    if (existing) {
      suggestion.status = SUGGESTION_ACCEPTED;
      await this.suggestions.save(suggestion);
      return existing;
    }

    let details: Awaited<ReturnType<TmdbService['getDetails']>>;
    try {
      details = await this.tmdb.getDetails(suggestion.mediaType, suggestion.tmdbId);
    } catch (e) {
      if (!(e instanceof TMDbError)) throw e;
      // TMDb kurz nicht erreichbar - lieber den Schnappschuss von der
      // Vorschlagserstellung nehmen, als das Annehmen ganz scheitern zu lassen.
      details = {
        tmdb_id: suggestion.tmdbId,
        media_type: suggestion.mediaType as 'movie' | 'tv',
        title: suggestion.title,
        original_title: null,
        year: suggestion.year,
        overview: null,
        poster_url: suggestion.posterUrl,
        genres: [],
        release_date: null,
        runtime_minutes: null,
        vote_average: null,
        vote_count: null,
      };
    }

    const created = await this.watchlist.createForUser(toUserId, details);
    suggestion.status = SUGGESTION_ACCEPTED;
    await this.suggestions.save(suggestion);
    return created;
  }

  async dismiss(suggestionId: number, toUserId: number): Promise<void> {
    const suggestion = await this.getPendingOrThrow(suggestionId, toUserId);
    suggestion.status = SUGGESTION_DISMISSED;
    await this.suggestions.save(suggestion);
  }
}
