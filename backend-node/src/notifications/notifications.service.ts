import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import nodemailer from 'nodemailer';
import { User } from '../entities/user.entity.js';
import type { WatchProviders } from '../tmdb/tmdb.service.js';

// Verschickt "dein Titel ist jetzt verfuegbar"-Benachrichtigungen fuer ein
// Konto, ueber welchen Kanal auch immer dieses Konto eingerichtet hat (siehe
// User.notifyNtfyTopic / User.notifyEmail). Beide sind optional; auf einem
// nicht eingerichteten Kanal wird nichts verschickt, und ein Fehler auf
// einem Kanal wirft nie - das laeuft aus der Hintergrund-Refresh-Schleife
// heraus, wo ein Netzwerk-Hickser beim Versenden nicht den ganzen Durchlauf
// abbrechen soll.
//
// - **ntfy** (https://ntfy.sh oder eine selbst gehostete Instanz, siehe
//   NTFY_SERVER): ein einzelner HTTP-POST, kein Konto/Zugangsdaten noetig
//   auf dem kostenlosen oeffentlichen Server - nur ein selbst gewaehltes
//   Topic (am besten schwer zu erraten, da jeder, der ein oeffentliches
//   ntfy.sh-Topic kennt, es mitlesen kann).
// - **E-Mail**: SMTP (STARTTLS), braucht SMTP_*-Umgebungsvariablen auf dem
//   Server (gemeinsame Mail-Relay-Zugangsdaten; der kontospezifische Teil
//   ist nur die Zieladresse in User.notifyEmail).
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  private ntfyServer = (process.env.NTFY_SERVER ?? 'https://ntfy.sh').replace(/\/$/, '');
  private smtpHost = process.env.SMTP_HOST ?? '';
  private smtpPort = Number(process.env.SMTP_PORT ?? '587');
  private smtpUsername = process.env.SMTP_USERNAME ?? '';
  private smtpPassword = process.env.SMTP_PASSWORD ?? '';
  private smtpFrom = process.env.SMTP_FROM || this.smtpUsername;

  private async sendNtfy(topic: string, title: string, message: string): Promise<void> {
    try {
      await axios.post(`${this.ntfyServer}/${topic}`, message, {
        headers: { Title: Buffer.from(title, 'ascii').toString('ascii') || 'Watchlist' },
        timeout: 10_000,
      });
    } catch (e) {
      this.logger.warn(`ntfy-Benachrichtigung fehlgeschlagen (Topic '${topic}'): ${e instanceof Error ? e.message : e}`);
    }
  }

  private async sendEmail(toAddr: string, subject: string, body: string): Promise<void> {
    if (!this.smtpHost) {
      this.logger.warn('E-Mail-Benachrichtigung uebersprungen: SMTP_HOST ist nicht konfiguriert.');
      return;
    }
    try {
      const transport = nodemailer.createTransport({
        host: this.smtpHost,
        port: this.smtpPort,
        secure: false,
        requireTLS: true,
        auth: this.smtpUsername ? { user: this.smtpUsername, pass: this.smtpPassword } : undefined,
      });
      await transport.sendMail({ from: this.smtpFrom, to: toAddr, subject, text: body });
    } catch (e) {
      this.logger.warn(`E-Mail-Benachrichtigung an '${toAddr}' fehlgeschlagen: ${e instanceof Error ? e.message : e}`);
    }
  }

  async notifyUser(user: User, title: string, message: string): Promise<void> {
    if (user.notifyNtfyTopic) await this.sendNtfy(user.notifyNtfyTopic, title, message);
    if (user.notifyEmail) await this.sendEmail(user.notifyEmail, title, message);
  }

  private providerNames(providers: WatchProviders | null | undefined): Set<string> {
    if (!providers || !providers.available) return new Set();
    const names = new Set<string>();
    for (const key of ['flatrate', 'free', 'ads'] as const) {
      for (const p of providers[key] ?? []) names.add(p.name);
    }
    return names;
  }

  // Anbieternamen, die in `newProviders` auftauchen, aber nicht in
  // `oldProviders` (z.B. nach einer erneuten Pruefung, die den Titel neu bei
  // einem Dienst findet). Entscheidet, ob ein Refresh ueberhaupt eine
  // Benachrichtigung wert ist.
  newlyAvailableProviders(oldProviders: WatchProviders | null | undefined, newProviders: WatchProviders): string[] {
    const oldNames = this.providerNames(oldProviders);
    const newNames = this.providerNames(newProviders);
    return [...newNames].filter((n) => !oldNames.has(n)).sort();
  }
}
