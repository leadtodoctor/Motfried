# ===========================================
# BACKEND - Production Multi-stage Dockerfile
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

# Copy source code
COPY . .

# Build application
RUN npm run build

# Keep only what the running app needs (argon2's native build stays; jest, ts-node etc. go)
RUN npm prune --omit=dev


# ----- Runner Stage -----
FROM node:20-alpine AS runner

WORKDIR /app

# Create non-root user for security
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nestjs -u 1001 -G nodejs

# Copy built application from builder
COPY --from=builder --chown=nestjs:nodejs /app/dist ./dist
COPY --from=builder --chown=nestjs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nestjs:nodejs /app/package.json ./

# Switch to non-root user
USER nestjs

# NODE_ENV=production is set by the platform (Railway variables), not here: the same image runs the local compose stack.

# Expose port (the platform may set PORT; the app listens on it)
EXPOSE 3000

# Health check: GET /api/health answers 200 only while the database answers
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider "http://127.0.0.1:${PORT:-3000}/api/health" || exit 1

# Start application
CMD ["node", "dist/main"]