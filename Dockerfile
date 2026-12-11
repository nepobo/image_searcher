# ---- stage 1: build the React frontend ----
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
RUN npm run build

# ---- stage 2: runtime — node serves the UI/API, python3 runs the downloader ----
FROM node:22-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server ./server
COPY scripts ./scripts
COPY --from=build /app/dist ./dist
RUN mkdir -p /app/photos /app/exports
# Bind all interfaces so the port is reachable from outside the container.
ENV HOST=0.0.0.0
EXPOSE 8790
# Persist downloaded photos and exports on the host via bind mounts.
VOLUME ["/app/photos", "/app/exports"]
CMD ["node", "server/index.mjs", "8790"]
