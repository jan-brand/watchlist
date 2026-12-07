import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WatchlistItem } from '../entities/watchlist-item.entity.js';
import { User } from '../entities/user.entity.js';
import { RefreshService } from './refresh.service.js';
import { BackupService } from './backup.service.js';
import { TmdbModule } from '../tmdb/tmdb.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';

@Module({
  imports: [ScheduleModule.forRoot(), TypeOrmModule.forFeature([WatchlistItem, User]), TmdbModule, NotificationsModule],
  providers: [RefreshService, BackupService],
})
export class ScheduledTasksModule {}
