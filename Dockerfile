# Stage 1: Build native dependencies (better-sqlite3)
FROM node:18-alpine AS builder

# Install build dependencies for native modules
RUN apk add --no-cache python3 make g++

WORKDIR /usr/src/app

# Copy package files
COPY package*.json ./

# Install all dependencies (including dev) to build native modules
RUN npm ci

# Copy the rest of the application
COPY . .


# Stage 2: Production runtime
FROM node:18-alpine

WORKDIR /usr/src/app

# Set production environment
ENV NODE_ENV=production

# Copy node_modules from builder
COPY --from=builder /usr/src/app/node_modules ./node_modules

# Copy application source
COPY --from=builder /usr/src/app/config.js ./
COPY --from=builder /usr/src/app/server.js ./
COPY --from=builder /usr/src/app/package.json ./
COPY --from=builder /usr/src/app/src ./src
COPY --from=builder /usr/src/app/public ./public

# Create data directory for SQLite database
RUN mkdir -p /usr/src/app/data && chown -R node:node /usr/src/app/data

# Run as non-root user for security
USER node

# Expose the API port
EXPOSE 3000

# Set environment variables for the container
ENV PORT=3000
ENV DB_PATH=/usr/src/app/data/jobq.db

# Run the application
CMD ["npm", "start"]
