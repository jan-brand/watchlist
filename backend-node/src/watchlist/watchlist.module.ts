import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WatchlistItem } from '../entities/watchlist-item.entity.js';
import { User } from '../entities/user.entity.js';
import { WatchlistService } from './watchlist.service.js';
import { WatchlistController } from './watchlist.controller.js';
import { PublicController } from './public.controller.js';
import { PublicPageController } from './public-page.controller.js';
import { TmdbModule } from '../tmdb/tmdb.module.js';
import { AuthModule } from '../auth/auth.module.js';

@Module({
  imports: [TypeOrmModule.forFeature([WatchlistItem, User]), TmdbModule, AuthModule],
  controllers: [WatchlistController, PublicController, PublicPageController],
  providers: [WatchlistService],
  exports: [WatchlistService],
})
export class WatchlistModule {}
