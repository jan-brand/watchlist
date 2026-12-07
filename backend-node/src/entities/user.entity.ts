import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

@Entity()
export class User {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ unique: true })
  username!: string;

  @Column()
  passwordHash!: string;

  @CreateDateColumn()
  createdAt!: Date;

  // JSON-encoded list of provider names (TMDb/JustWatch spelling, e.g.
  // "Netflix", "Amazon Prime Video") this account is subscribed to.
  @Column({ type: 'text', nullable: true })
  subscribedProvidersJson!: string | null;

  @Column({ type: 'text', nullable: true })
  notifyEmail!: string | null;

  @Column({ type: 'text', nullable: true })
  notifyNtfyTopic!: string | null;

  // Opt-in, unauthenticated read-only share link token. null = disabled.
  @Column({ type: 'text', nullable: true, unique: true })
  publicShareToken!: string | null;

  // TOTP two-factor auth (RFC 6238).
  @Column({ type: 'text', nullable: true })
  totpSecret!: string | null;

  @Column({ default: false })
  totpEnabled!: boolean;
}
