# Emoji für jedes Display: Noto Color Emoji (SIL OFL 1.1) aus Debian, in einem eigenen Schritt, damit das Bild keine
# Paketlisten mitschleppt. Alfred liefert die Schrift an seine Seiten aus (web.ts), kein Display muss etwas installieren.
FROM node:24-slim AS schrift
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-color-emoji && rm -rf /var/lib/apt/lists/*

# Node 24: der Mail-MCP-Server braucht es. Die MCP-Server startet der Worker selbst (npx), ihr Download liegt im Volume npm.
FROM node:24-slim
WORKDIR /app
ENV NODE_OPTIONS="--no-network-family-autoselection --dns-result-order=ipv4first"
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund
COPY src ./src
COPY seite ./seite
COPY sprachen ./sprachen
COPY --from=schrift /usr/share/fonts/truetype/noto/NotoColorEmoji.ttf ./seite/schrift/emoji.ttf
COPY --from=schrift /usr/share/doc/fonts-noto-color-emoji/copyright ./seite/schrift/emoji-lizenz.txt
COPY beispiele ./beispiele
# Die Fühler für die Rechner (amrechner.ts): Alfred gibt sie beim Verbinden aus
COPY fuehler ./fuehler
RUN mkdir -p /home/node/.npm && chown -R node:node /home/node/.npm
# Welche Fassung hier läuft und welche Brücke dazugehört. Setzt scripts/dc aus Git ein. Steht unten, damit ein
# neuer Wert nur diese Schicht neu baut
ARG ALFRED_FASSUNG=unbekannt
ARG BRUECKE_FASSUNG=unbekannt
ENV ALFRED_FASSUNG=$ALFRED_FASSUNG BRUECKE_FASSUNG=$BRUECKE_FASSUNG
USER node
CMD ["npm", "start", "--silent"]
