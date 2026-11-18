# ===========================================
# FRONTEND - Production Multi-stage Dockerfile
# ===========================================

# ----- Builder Stage -----
FROM node:20-alpine AS builder

WORKDIR /app

# Install build dependencies
RUN apk add --no-cache python3 make g++

# Copy package files
COPY package*.json ./

# Install ALL dependencies (including devDependencies for build)
# npm ci needs package-lock.json in step with package.json; a dependency added without a fresh lock still builds
RUN npm ci || npm install --no-audit --no-fund

# The backend's origin, without /api. Read at build time for the /api proxy (next.config.js rewrites)
ARG API_URL=http://backend:3000
ENV API_URL=$API_URL

# Copy source code
COPY . .

# Build Next.js application (output: standalone)
RUN npm run build


# ----- Runner Stage -----
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3001
ENV HOSTNAME=0.0.0.0

# ...and at run time by the pages that read the session on the server (lib/api.ts); without it they would
# call 127.0.0.1, which inside this container is not the backend
ARG API_URL=http://backend:3000
ENV API_URL=$API_URL

# Create non-root user for security
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nextjs -u 1001 -G nodejs

# Copy standalone build output
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

# Switch to non-root user
USER nextjs

# Expose port
EXPOSE 3001

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3001/ || exit 1

# Start Next.js standalone server
CMD ["node", "server.js"]