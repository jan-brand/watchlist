import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WatchlistItem } from '../entities/watchlist-item.entity.js';
import { User } from '../entities/user.entity.js';
import { TmdbService, TMDbError, type WatchProviders } from '../tmdb/tmdb.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Entspricht main.py's _background_refresh_loop(): prueft periodisch fuer
// jeden Watchlist-Eintrag (ueber alle Konten hinweg) die
// Standard-Region-Verfuegbarkeit erneut, benachrichtigt den jeweiligen
// Besitzer bei neuer Verfuegbarkeit bei einem abonnierten Dienst oder wenn
// der Titel inzwischen erschienen ist, und cached das Ergebnis.
// REFRESH_INTERVAL_HOURS=0 deaktiviert den Hintergrund-Job komplett (dann
// zaehlt nur noch der manuelle "Verfuegbarkeit aktualisieren"-Button).
@Injectable()
export class RefreshService implements OnModuleInit {
  private readonly logger = new Logger(RefreshService.name);

  constructor(
    @InjectRepository(WatchlistItem) private items: Repository<WatchlistItem>,
    @InjectRepository(User) private users: Repository<User>,
    private tmdb: TmdbService,
    private notifications: NotificationsService,
    private scheduler: SchedulerRegistry,
  ) {}

  onModuleInit(): void {
    const hours = Number(process.env.REFRESH_INTERVAL_HOURS ?? '24');
    if (!(hours > 0)) {
      this.logger.log('Automatische Verfuegbarkeitspruefung deaktiviert (REFRESH_INTERVAL_HOURS=0).');
      return;
    }

    // Einmal kurz nach dem Start laufen lassen, danach in festem Intervall.
    const initial = setTimeout(() => {
      void this.refreshAllOnce();
      const interval = setInterval(() => void this.refreshAllOnce(), hours * 3600_000);
      this.scheduler.addInterval('watchlist-refresh', interval);
    }, 30_000);
    this.scheduler.addTimeout('watchlist-refresh-initial', initial);
    this.logger.log(`Automatische Verfuegbarkeitspruefung aktiv (alle ${hours}h).`);
  }

  private async maybeNotifyRelease(item: WatchlistItem): Promise<void> {
    if (!item.userId || !item.releaseDate || item.releaseNotified) return;

    const release = new Date(`${item.releaseDate}T00:00:00Z`);
    if (Number.isNaN(release.getTime())) return;
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    if (release > today) return;

    const owner = await this.users.findOne({ where: { id: item.userId } });
    if (owner) {
      const yearSuffix = item.year ? ` (${item.year})` : '';
      await this.notifications.notifyUser(
        owner,
        `${item.title} ist jetzt erschienen!`,
        `${item.title}${yearSuffix} ist seit ${item.releaseDate} erschienen/veroeffentlicht.`,
      );
    }
    item.releaseNotified = true;
  }

  private async maybeNotifyNewAvailability(item: WatchlistItem, oldProvidersJson: string | null, newProviders: WatchProviders): Promise<void> {
    if (!item.userId) return;

    const oldProviders: WatchProviders | null = oldProvidersJson ? JSON.parse(oldProvidersJson) : null;
    const newly = this.notifications.newlyAvailableProviders(oldProviders, newProviders);
    if (newly.length === 0) return;

    const owner = await this.users.findOne({ where: { id: item.userId } });
    if (!owner) return;

    const subscribed: string[] = owner.subscribedProvidersJson ? JSON.parse(owner.subscribedProvidersJson) : [];
    const relevant = subscribed.length > 0 ? newly.filter((p) => subscribed.includes(p)) : newly;
    if (relevant.length === 0) return;

    const yearSuffix = item.year ? ` (${item.year})` : '';
    await this.notifications.notifyUser(
      owner,
      `${item.title} ist jetzt verfuegbar!`,
      `${item.title}${yearSuffix} ist jetzt bei ${relevant.join(', ')} verfuegbar.`,
    );
  }

  private async refreshOne(itemId: number): Promise<void> {
    const item = await this.items.findOne({ where: { id: itemId } });
    if (!item) return;

    await this.maybeNotifyRelease(item);

    let providers: WatchProviders;
    try {
      providers = await this.tmdb.getWatchProviders(item.mediaType, item.tmdbId);
    } catch (e) {
      if (!(e instanceof TMDbError)) throw e;
      this.logger.warn(`Auto-Refresh fuer '${item.title}' (id=${item.id}) fehlgeschlagen: ${e.message}`);
      await this.items.save(item); // den ggf. oben gesetzten releaseNotified-Flag trotzdem persistieren
      return;
    }

    await this.maybeNotifyNewAvailability(item, item.providersJson, providers);

    item.providersJson = JSON.stringify(providers);
    item.providersCheckedAt = new Date();
    await this.items.save(item);
  }

  async refreshAllOnce(): Promise<void> {
    const ids = (await this.items.find({ select: { id: true } })).map((i) => i.id);
    this.logger.log(`Auto-Refresh: pruefe ${ids.length} Eintraege (Region ${this.tmdb.defaultRegion})...`);
    for (const id of ids) {
      try {
        await this.refreshOne(id);
      } catch (e) {
        this.logger.error(`Auto-Refresh fuer Eintrag ${id} unerwartet fehlgeschlagen: ${e instanceof Error ? e.message : e}`);
      }
      // Kleine Pause zwischen den Aufrufen, um bei grossen Watchlists klar
      // unter TMDb's Rate-Limit zu bleiben.
      await sleep(300);
    }
    this.logger.log('Auto-Refresh: fertig.');
  }
}
