# Alternative to the systemd setup: run everything in one container.
# Build from the PROJECT ROOT (the folder containing app/ and server/):
#     docker build -f deploy/Dockerfile -t klepto .
#     docker run -p 8080:8080 klepto
# Or simply: docker compose -f deploy/docker-compose.yml up -d --build

# ---- Stage 1: build the web app ----
FROM node:20-alpine AS app-build
WORKDIR /src/app
COPY app/package.json app/package-lock.json ./
RUN npm ci
COPY app/ ./
RUN npm run build

# ---- Stage 2: small runtime image with just the server + built files ----
FROM node:20-alpine
ENV NODE_ENV=production PORT=8080 STATIC_DIR=/srv/app/dist
WORKDIR /srv/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/server.js ./
COPY --from=app-build /src/app/dist /srv/app/dist
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost:8080/health || exit 1
CMD ["node", "server.js"]
