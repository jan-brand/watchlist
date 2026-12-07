import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

export const STATUS_PLANNED = 'geplant';
export const STATUS_WATCHING = 'schaue';
export const STATUS_DONE = 'fertig';
export const VALID_STATUSES = new Set([STATUS_PLANNED, STATUS_WATCHING, STATUS_DONE]);

@Entity()
export class WatchlistItem {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'int', nullable: true })
  userId!: number | null;

  @Index()
  @Column()
  tmdbId!: number;

  @Column()
  mediaType!: string; // "movie" | "tv"

  @Column()
  title!: string;

  @Column({ type: 'text', nullable: true })
  originalTitle!: string | null;

  @Column({ type: 'text', nullable: true })
  year!: string | null;

  @Column({ type: 'text', nullable: true })
  overview!: string | null;

  @Column({ type: 'text', nullable: true })
  posterUrl!: string | null;

  // Cached default-region watch providers, as a JSON string.
  @Column({ type: 'text', nullable: true })
  providersJson!: string | null;

  @Column({ type: 'datetime', nullable: true })
  providersCheckedAt!: Date | null;

  @Column({ default: STATUS_PLANNED })
  status!: string;

  @Column({ type: 'int', nullable: true })
  rating!: number | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'text', nullable: true })
  genresJson!: string | null;

  @Column({ type: 'text', nullable: true })
  releaseDate!: string | null;

  @Column({ default: false })
  releaseNotified!: boolean;

  @Column({ type: 'int', nullable: true })
  runtimeMinutes!: number | null;

  // TMDb's eigene Durchschnittsbewertung (0-10) der Plattform-Nutzer, nicht
  // zu verwechseln mit `rating` oben (das ist die persoenliche 1-5-Sterne-
  // Bewertung in dieser App).
  @Column({ type: 'real', nullable: true })
  voteAverage!: number | null;

  @Column({ type: 'int', nullable: true })
  voteCount!: number | null;

  @Column({ type: 'int', nullable: true })
  watchedSeason!: number | null;

  @Column({ type: 'int', nullable: true })
  watchedEpisode!: number | null;

  // true = on the single server-wide shared/family list, visible/editable
  // by every account, instead of just `userId`'s own personal list.
  @Column({ default: false })
  isShared!: boolean;

  @CreateDateColumn()
  addedAt!: Date;
}
