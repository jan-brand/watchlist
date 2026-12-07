import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'node:path';
import { User } from './entities/user.entity.js';
import { WatchlistItem } from './entities/watchlist-item.entity.js';
import { AuthSession } from './entities/auth-session.entity.js';
import { Suggestion } from './entities/suggestion.entity.js';
import { AuthModule } from './auth/auth.module.js';
import { TmdbModule } from './tmdb/tmdb.module.js';
import { WatchlistModule } from './watchlist/watchlist.module.js';
import { SuggestionsModule } from './suggestions/suggestions.module.js';
import { ScheduledTasksModule } from './scheduled-tasks/scheduled-tasks.module.js';

@Module({
  imports: [
    // Liefert den gebauten React-Frontend-Build mit aus (public/, siehe
    // Dockerfile), damit ein Container + ein Port fuer alles reicht - genau
    // wie beim alten Python-Backend, das sein static/index.html auch selbst
    // auslieferte. Apache muss dafuer nicht geaendert werden.
    ServeStaticModule.forRoot({
      rootPath: join(process.cwd(), 'public'),
      exclude: ['/api/{*path}'],
    }),
    TypeOrmModule.forRoot({
      type: 'better-sqlite3',
      database: process.env.DATABASE_PATH ?? './data/watchlist.sqlite',
      entities: [User, WatchlistItem, AuthSession, Suggestion],
      // Additive auto-migration is fine for this project's size (see the
      // Python version's _ensure_columns()/_run_migrations() for the same
      // philosophy); a destructive schema change should still go through a
      // real TypeORM migration instead of relying on this.
      synchronize: true,
    }),
    AuthModule,
    TmdbModule,
    WatchlistModule,
    SuggestionsModule,
    ScheduledTasksModule,
  ],
})
export class AppModule {}
