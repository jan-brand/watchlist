import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  InternalServerErrorException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard, type RequestWithUser } from '../auth/auth.guard.js';
import { WatchlistService } from './watchlist.service.js';
import { TmdbService, TMDbError } from '../tmdb/tmdb.service.js';
import { COMMON_REGIONS } from './regions.js';

@UseGuards(AuthGuard)
@Controller('api')
export class WatchlistController {
  constructor(
    private watchlist: WatchlistService,
    private tmdb: TmdbService,
  ) {}

  private async tmdbOrThrow<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof TMDbError) throw new InternalServerErrorException(e.message);
      throw e;
    }
  }

  // ---------- Search (TMDb passthrough) ----------

  @Get('search')
  async search(@Req() req: RequestWithUser, @Query('q') q: string) {
    if (!q || q.trim().length < 2) throw new BadRequestException('Suchbegriff zu kurz.');
    const [results, ownKeys] = await Promise.all([
      this.tmdbOrThrow(() => this.tmdb.searchMulti(q.trim())),
      this.watchlist.getOwnKeysForUser(req.user.id),
    ]);
    return results.map((r) => ({ ...r, in_watchlist: ownKeys.has(`${r.media_type}:${r.tmdb_id}`) }));
  }

  @Get('tmdb/:mediaType/:tmdbId')
  async tmdbDetails(@Param('mediaType') mediaType: string, @Param('tmdbId', ParseIntPipe) tmdbId: number) {
    if (mediaType !== 'movie' && mediaType !== 'tv') {
      throw new BadRequestException("media_type muss 'movie' oder 'tv' sein.");
    }
    return this.tmdbOrThrow(() => this.tmdb.getDetails(mediaType, tmdbId));
  }

  // ---------- Watchlist CRUD ----------

  @Get('watchlist')
  async list(@Req() req: RequestWithUser, @Query('scope') scope = 'mine') {
    if (scope !== 'mine' && scope !== 'shared') {
      throw new BadRequestException("scope muss 'mine' oder 'shared' sein.");
    }
    return this.watchlist.list(scope, req.user.id);
  }

  @Post('watchlist')
  async add(@Req() req: RequestWithUser, @Body() body: { tmdb_id: number; media_type: string; shared?: boolean }) {
    return this.tmdbOrThrow(() =>
      this.watchlist.add(req.user.id, req.user.username, body.tmdb_id, body.media_type, !!body.shared),
    );
  }

  @Patch('watchlist/:id')
  async update(
    @Req() req: RequestWithUser,
    @Param('id', ParseIntPipe) id: number,
    @Body()
    body: { status?: string; rating?: number | null; notes?: string | null; watched_season?: number | null; watched_episode?: number | null },
  ) {
    return this.watchlist.update(id, req.user.id, body);
  }

  @Delete('watchlist/:id')
  async remove(@Req() req: RequestWithUser, @Param('id', ParseIntPipe) id: number) {
    await this.watchlist.remove(id, req.user.id);
    return { ok: true };
  }

  @Post('watchlist/:id/refresh')
  async refresh(@Req() req: RequestWithUser, @Param('id', ParseIntPipe) id: number) {
    return this.tmdbOrThrow(() => this.watchlist.refreshProviders(id, req.user.id));
  }

  @Get('watchlist/:id/providers')
  async providersForRegion(@Req() req: RequestWithUser, @Param('id', ParseIntPipe) id: number, @Query('region') region: string) {
    const item = await this.watchlist.getAccessibleOrThrow(id, req.user.id);
    if (!region || region.length !== 2) {
      throw new BadRequestException("region muss ein 2-Buchstaben-Laendercode sein, z.B. 'US'.");
    }
    return this.tmdbOrThrow(() => this.tmdb.getWatchProviders(item.mediaType, item.tmdbId, region.toUpperCase()));
  }

  @Get('watchlist/:id/providers/common')
  async providersForCommonRegions(@Req() req: RequestWithUser, @Param('id', ParseIntPipe) id: number) {
    const item = await this.watchlist.getAccessibleOrThrow(id, req.user.id);
    const codes = COMMON_REGIONS.map(([code]) => code);
    const labels = Object.fromEntries(COMMON_REGIONS);
    const results = await this.tmdbOrThrow(() => this.tmdb.getWatchProvidersMulti(item.mediaType, item.tmdbId, codes));
    return codes.map((code) => ({ label: labels[code], ...results[code] }));
  }

  @Get('watchlist/:id/trailer')
  async trailer(@Req() req: RequestWithUser, @Param('id', ParseIntPipe) id: number) {
    const item = await this.watchlist.getAccessibleOrThrow(id, req.user.id);
    const key = await this.tmdbOrThrow(() => this.tmdb.getTrailerKey(item.mediaType, item.tmdbId));
    return { youtube_key: key };
  }

  @Get('watchlist/:id/similar')
  async similar(@Req() req: RequestWithUser, @Param('id', ParseIntPipe) id: number) {
    const item = await this.watchlist.getAccessibleOrThrow(id, req.user.id);
    const [results, ownKeys] = await Promise.all([
      this.tmdbOrThrow(() => this.tmdb.getRecommendations(item.mediaType, item.tmdbId)),
      this.watchlist.getOwnKeysForUser(req.user.id),
    ]);
    return results.map((r) => ({ ...r, in_watchlist: ownKeys.has(`${r.media_type}:${r.tmdb_id}`) }));
  }

  @Get('watchlist/export')
  async export(
    @Req() req: RequestWithUser,
    @Res() res: Response,
    @Query('format') format = 'json',
    @Query('scope') scope = 'mine',
  ) {
    if (format !== 'json' && format !== 'csv') throw new BadRequestException("format muss 'json' oder 'csv' sein.");
    if (scope !== 'mine' && scope !== 'shared') throw new BadRequestException("scope muss 'mine' oder 'shared' sein.");

    const { content, contentType, filename } = await this.watchlist.export(format, scope, req.user.id);
    res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
    res.setHeader('Content-Type', contentType);
    res.send(content);
  }
}
