# ===================================================
# Stage 1: Build stage
# ===================================================
FROM node:22-alpine AS builder

WORKDIR /usr/src/app

# Install build tools if required by native dependencies
RUN apk add --no-cache python3 make g++

# Copy package files
COPY package*.json tsconfig.json ./

# Install all dependencies (including devDependencies)
RUN npm ci

# Copy source code
COPY src/ ./src/
COPY scripts/ ./scripts/

# Compile TypeScript
RUN npm run build

# ===================================================
# Stage 2: Production runtime stage
# ===================================================
FROM node:22-alpine AS runner

WORKDIR /usr/src/app

# Install dumb-init to properly forward signals to Node.js
RUN apk add --no-cache dumb-init curl

ENV NODE_ENV=production
ENV PORT=4000

# Copy package files
COPY package*.json ./

# Install only production dependencies
RUN npm ci --omit=dev && npm cache clean --force

# Copy compiled JavaScript output from builder
COPY --from=builder /usr/src/app/dist ./dist
COPY --from=builder /usr/src/app/scripts ./scripts

# Set ownership to unprivileged node user
RUN chown -R node:node /usr/src/app

# Run as non-root user
USER node

EXPOSE 4000

# Container liveness check
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -f http://localhost:4000/api/v1/health/live || exit 1

ENTRYPOINT ["/usr/bin/dumb-init", "--"]
CMD ["node", "dist/server.js"]
