import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Suggestion } from '../entities/suggestion.entity.js';
import { User } from '../entities/user.entity.js';
import { SuggestionsService } from './suggestions.service.js';
import { SuggestionsController } from './suggestions.controller.js';
import { TmdbModule } from '../tmdb/tmdb.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { WatchlistModule } from '../watchlist/watchlist.module.js';

@Module({
  imports: [TypeOrmModule.forFeature([Suggestion, User]), TmdbModule, AuthModule, WatchlistModule],
  controllers: [SuggestionsController],
  providers: [SuggestionsService],
})
export class SuggestionsModule {}
