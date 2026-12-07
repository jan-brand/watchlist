import { Entity, PrimaryColumn, Column, Index } from 'typeorm';

// A logged-in web/extension session token. Persisted in the DB rather than
// kept in memory, so a backend restart/redeploy doesn't force everyone to
// log back in - only an actually-expired or explicitly logged-out session
// is rejected.
@Entity()
export class AuthSession {
  @PrimaryColumn()
  token!: string;

  @Index()
  @Column()
  userId!: number;

  @Column({ type: 'datetime' })
  expiry!: Date;
}
