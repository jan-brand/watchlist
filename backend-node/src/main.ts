import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // The Firefox extension calls this API from a moz-extension:// origin,
  // and the browser-based web UI may be opened from any host/port during
  // local testing, so CORS is wide open here. Per-account auth (session
  // cookie or Authorization header, see auth/) is what actually protects
  // the data.
  app.enableCors({ origin: true, credentials: true });
  app.use(cookieParser());

  const port = process.env.PORT ?? 8000;
  await app.listen(port);
  console.log(`Watchlist API läuft auf Port ${port}`);
}
await bootstrap();
