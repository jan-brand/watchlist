import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

export const SUGGESTION_PENDING = 'pending';
export const SUGGESTION_ACCEPTED = 'accepted';
export const SUGGESTION_DISMISSED = 'dismissed';

// Ein Titel, den ein Konto einem anderen empfiehlt. Bewusst eine eigene,
// schlanke Tabelle statt WatchlistItem wiederzuverwenden: ein Vorschlag
// steht auf niemandes Watchlist, und das Annehmen erzeugt einen eigenen,
// unabhaengigen WatchlistItem-Eintrag fuer den Empfaenger (loescht der
// Absender seinen eigenen Eintrag spaeter, bleibt die Kopie des Empfaengers
// unberuehrt).
@Entity()
export class Suggestion {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  tmdbId!: number;

  @Column()
  mediaType!: string;

  @Column()
  title!: string;

  @Column({ type: 'text', nullable: true })
  year!: string | null;

  @Column({ type: 'text', nullable: true })
  posterUrl!: string | null;

  @Index()
  @Column()
  fromUserId!: number;

  @Index()
  @Column()
  toUserId!: number;

  @Column({ default: SUGGESTION_PENDING })
  status!: string;

  @CreateDateColumn()
  createdAt!: Date;
}
