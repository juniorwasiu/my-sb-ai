FROM node:22-bookworm-slim

WORKDIR /app

# Install dependencies first for Docker layer caching
COPY package.json package-lock.json ./
RUN npm ci

# Copy application source
COPY . .

# Build Next.js production bundle
RUN npm run build

# Ensure scraper data directory exists (mount as Persistent Storage in Coolify)
RUN mkdir -p /app/scraper/data/results && chmod +x /app/start.sh

ENV NODE_ENV=production
ENV PORT=3000
ENV SCRAPER_DATA_DIR=/app/scraper/data

EXPOSE 3000

CMD ["/app/start.sh"]
