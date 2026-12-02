FROM node:22-slim AS base

# Install dependencies for downloading and running Stockfish
RUN apt-get update && apt-get install -y \
    wget \
    xz-utils \
    && rm -rf /var/lib/apt/lists/*

# Download and install Stockfish 18 (BMI2 binary)
RUN wget https://github.com/official-stockfish/Stockfish/releases/download/sf_18/stockfish-ubuntu-x86-64-bmi2.tar -O stockfish.tar \
    && tar -xf stockfish.tar \
    && mv stockfish/stockfish-ubuntu-x86-64-bmi2 /usr/local/bin/stockfish \
    && chmod +x /usr/local/bin/stockfish \
    && rm -rf stockfish.tar stockfish

WORKDIR /app

# Install production Node dependencies once in the shared base stage
COPY package*.json ./
RUN npm ci --omit=dev

# --- Interactive API & WebSocket Backend ---
FROM base AS backend

COPY index.js .
COPY lib ./lib
COPY routes ./routes
COPY ws ./ws
COPY config.json.example .

EXPOSE 5000

CMD ["node", "index.js"]

# --- Background Analysis Bot ---
FROM base AS analysis-bot

COPY analysis-bot.js .
COPY lib ./lib
COPY config.json.example .

# Placeholders for mounted volumes
RUN echo "[]" > analyzed_games.json \
    && mkdir -p results pgns

CMD ["node", "analysis-bot.js"]
