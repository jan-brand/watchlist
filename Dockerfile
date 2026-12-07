# Baut Frontend (React) und Backend (NestJS) und liefert beides aus einem
# einzigen Container ueber Port 8000 aus - das Backend serviert den
# gebauten Frontend-Build direkt mit (siehe ServeStaticModule in
# backend-node/src/app.module.ts), genau wie das alte Python-Backend sein
# static/index.html selbst auslieferte. Apache/Reverse-Proxy braucht dafuer
# keine Aenderung (siehe deploy/apache-watchlist.conf).

FROM node:22-slim AS frontend-build
WORKDIR /app
COPY frontend-react/package*.json ./
# --ignore-scripts: verhindert, dass npm bei nativen Paketen (z.B. ueber
# better-sqlite3's binding.gyp) versucht, von nodejs.org Header nachzuladen
# und neu zu kompilieren, statt die im Paket mitgelieferten prebuilds/ zu
# nutzen - in abgeschotteten Build-Umgebungen schlaegt dieser Nachlade-Schritt
# sonst fehl.
RUN npm ci --legacy-peer-deps --ignore-scripts
COPY frontend-react/ ./
RUN npm run build

FROM node:22-slim AS backend-build
WORKDIR /app
COPY backend-node/package*.json ./
RUN npm ci --legacy-peer-deps --ignore-scripts
COPY backend-node/ ./
RUN npm run build

FROM node:22-slim AS backend-deps
WORKDIR /app
COPY backend-node/package*.json ./
RUN npm ci --omit=dev --legacy-peer-deps --ignore-scripts

FROM node:22-slim
WORKDIR /app
COPY --from=backend-deps /app/node_modules ./node_modules
COPY --from=backend-build /app/dist ./dist
COPY --from=backend-build /app/scripts ./scripts
COPY --from=frontend-build /app/dist ./public

RUN mkdir -p /app/data
VOLUME ["/app/data"]

EXPOSE 8000
CMD ["node", "dist/main.js"]
