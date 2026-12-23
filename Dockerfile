FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY . .
RUN mkdir /data && chown node:node /data
ENV STUDIO_CONTAINER=1 STUDIO_DATA_DIR=/data PORT=4173
USER node
EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=10s CMD node -e "fetch('http://127.0.0.1:4173/api/ready').then(r=>process.exit(r.ok?0:1))"
CMD ["node","server.mjs"]
