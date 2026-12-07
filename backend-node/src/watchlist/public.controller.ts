import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../entities/user.entity.js';
import { WatchlistService } from './watchlist.service.js';

// Bewusst OHNE AuthGuard: der Link ist genau dafuer gedacht, ohne Login
// angeschaut zu werden (sofern der Besitzer das Teilen aktiviert hat).
@Controller('api/public')
export class PublicController {
  constructor(
    @InjectRepository(User) private users: Repository<User>,
    private watchlist: WatchlistService,
  ) {}

  @Get(':token')
  async publicWatchlist(@Param('token') token: string) {
    const user = await this.users.findOne({ where: { publicShareToken: token } });
    if (!user) {
      throw new NotFoundException('Dieser Link ist nicht (mehr) gueltig.');
    }
    return { username: user.username, items: await this.watchlist.publicListForUser(user.id) };
  }
}
