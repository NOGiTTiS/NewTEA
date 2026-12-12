# Multi-stage Dockerfile for Triam Evaluation and Assessment (NewTEA) Frontend
FROM oven/bun:1.3.9-alpine AS base
WORKDIR /app

# 1. Install dependencies
FROM base AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# 2. Build the application
FROM base AS builder
WORKDIR /app
ARG BACKEND_INTERNAL_URL=http://tea-backend:8080
ENV BACKEND_INTERNAL_URL=$BACKEND_INTERNAL_URL
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN bun run build

# 3. Production runner
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

ENV TZ=Asia/Bangkok

RUN apk add --no-cache tzdata \
    && cp /usr/share/zoneinfo/Asia/Bangkok /etc/localtime \
    && echo "Asia/Bangkok" > /etc/timezone \
    && adduser -D -H -u 1001 appuser

# Copy output files owned by non-root user
COPY --chown=1001:1001 --from=builder /app/public ./public
COPY --chown=1001:1001 --from=builder /app/.next/standalone ./
COPY --chown=1001:1001 --from=builder /app/.next/static ./.next/static

USER appuser

EXPOSE 3000

CMD ["bun", "server.js"]
