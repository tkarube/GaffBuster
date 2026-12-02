FROM node:22-slim AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# Serve the compiled production bundle over HTTPS on port 5173
FROM node:22-slim AS production

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY vite.config.ts ./
COPY --from=builder /app/dist ./dist

EXPOSE 5173

CMD ["./node_modules/.bin/vite", "preview", "--host", "0.0.0.0", "--port", "5173"]
