# Image Cloud Run de Grenzr : serveur Node + données générées par `npm run build-data`.
FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server ./server
COPY public ./public
# Seuls ces trois fichiers sont lus à l'exécution (data/cache ne sert qu'au build)
COPY data/network.json data/timetable.json data/distriflex.json ./data/

USER node
# Cloud Run fournit PORT (8080)
CMD ["node", "server/server.mjs"]
