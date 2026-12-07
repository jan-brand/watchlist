import { Body, Controller, Get, Param, ParseIntPipe, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type RequestWithUser } from '../auth/auth.guard.js';
import { SuggestionsService } from './suggestions.service.js';
import { WatchlistService } from '../watchlist/watchlist.service.js';

@UseGuards(AuthGuard)
@Controller('api')
export class SuggestionsController {
  constructor(
    private suggestions: SuggestionsService,
    private watchlist: WatchlistService,
  ) {}

  @Get('users')
  async listOtherUsers(@Req() req: RequestWithUser) {
    return this.suggestions.listOtherUsers(req.user.id);
  }

  @Post('watchlist/:id/suggest')
  async suggest(
    @Req() req: RequestWithUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { to_username: string },
  ) {
    const item = await this.watchlist.getAccessibleOrThrow(id, req.user.id);
    return this.suggestions.suggest(
      req.user.id,
      { tmdbId: item.tmdbId, mediaType: item.mediaType, title: item.title, year: item.year, posterUrl: item.posterUrl },
      body.to_username,
    );
  }

  @Get('suggestions')
  async list(@Req() req: RequestWithUser) {
    return this.suggestions.list(req.user.id);
  }

  @Post('suggestions/:id/accept')
  async accept(@Req() req: RequestWithUser, @Param('id', ParseIntPipe) id: number) {
    return this.suggestions.accept(id, req.user.id);
  }

  @Post('suggestions/:id/dismiss')
  async dismiss(@Req() req: RequestWithUser, @Param('id', ParseIntPipe) id: number) {
    await this.suggestions.dismiss(id, req.user.id);
    return { ok: true };
  }
}
