# GaffBuster ♟️ (v2.2.5)

GaffBuster is a high-performance, web-based chess analysis application powered by **Stockfish 18**. It imports games from Chess.com or local PGNs, visualizes evaluation trends with real-time graphs, and performs deep game reviews with move quality classification.

## Recent Architecture & Quality Improvements
-   **Modular Frontend & Backend**: Split the frontend into strict TypeScript modules (`types/`, `utils/`, `hooks/` including `useGameState`, `components/`) and extracted backend REST routes (`backend/routes/`), WebSocket sessions (`backend/ws/`), and shared utilities (`backend/lib/`).
-   **Interactive Top Lines Research Mode**: Clicking any candidate line in the **Top Lines** table plays that move directly on the board and enters Research Mode (branching), with seamless return to the main line when navigating back to or before the branch origin.
-   **Live-Reloading User Store**: Changes made to `backend/users.json` via `make add-user` are detected automatically by file mtime and applied without restarting the backend container.
-   **Configurable Bot Polling Interval**: `analysis-bot.js` honors `analysisIntervalHours` in `backend/config.json` (falling back to 10 minutes when unset or invalid).
-   **Unified Multi-Stage Docker Builds & Production Frontend**: Consolidated `backend/Dockerfile` into shared multi-stage targets (`backend` and `analysis-bot`), served the compiled production frontend bundle with vendor chunk splitting, and audited dependencies to 0 known vulnerabilities.
-   **Reliability & Performance Fixes**:
    *   Eliminated stale closures during game switching (ensuring accurate YOU vs. OPPONENT review statistics and server saves).
    *   Added dirty-flag tracking to the 250ms UI sync loop and in-memory caching for `localStorage` status checks to eliminate idle re-renders.
    *   Switched WebSocket upgrade authentication to asynchronous `bcrypt.compare` with support for passwords containing `:`.
    *   Added atomic JSON writes (temp file + rename) and per-file error isolation for local PGN loading.
-   **Automated Test Suite**: Added unit and REST API integration tests for both backend and frontend via Node's built-in test runner (`npm test`).

## Release History

### v2.2.5
-   **Engine Synchronization**: Fixed a race condition where the main evaluation bar would temporarily display the wrong +/- sign when navigating between moves. Stockfish's `isready` and `readyok` commands are now used to isolate evaluation streams between positions.

### v2.2.4
-   **Dynamic Scan Engine Recovery**: Automatically respawns the background scan engine and dynamically re-allocates 50/50 CPU resources if a new scan/branch request is received after the main engine has been upgraded to full power.
-   **Non-Blocking Engine Reconfiguration**: Improved real-time board analysis responsiveness by explicitly stopping the main Stockfish engine (`stop` command) before modifying its Threads or Hash options during resource reallocation.
-   **Custom FEN Support in Bot**: Updated the background analysis bot to correctly load game FEN headers instead of defaulting to the standard starting position.

### v2.2.3
-   **Dynamic Thread Reallocation**: Automatically upgrades the main engine to 100% CPU threads once the background scan is complete, maximizing analysis depth for the current position.
-   **Robust Process Management**: Fixed issues with duplicate Stockfish processes by implementing explicit cleanup on startup, shutdown, and reallocation.
-   **Automated Permission Handling**: Improved Makefile and backend logic to prevent root-owned directory issues and ensure consistent file access.
-   **UI Persistence**: Analysis indicators (quality dots) persist even after clearing the browser cache, as long as the data exists on the server.
-   **Analysis Status Badges**: Added clear analysis depth status badges to the evaluation graph.

## Key Features

-   **Unified Evaluation System**: Absolute consistency in evaluation signs and colors across the entire UI.
    *   **White-POV Standard**: Always uses standard chess notation (Positive = White advantage, Negative = Black advantage).
    *   **Advantage-Based Coloring**: Numerical values turn **green** whenever the user has the advantage, based on their assigned color.
-   **Deep Engine Integration**: High-performance Stockfish integration with 50/50 thread/hash allocation between interactive analysis and background scanning, automatically upgrading the main engine to 100% resources once scanning finishes.
-   **Research Mode (Branching)**: Explore variations by dragging pieces on the board or clicking any candidate move in **Top Lines**. Returning to or before the branch origin automatically restores the original game line.
-   **Parallel Background Analysis**: The analysis bot uses a **Worker Pool** (2 parallel workers) to analyze multiple positions concurrently, maximizing throughput and reaching Depth 30+ faster.
-   **Refined Evaluation Graph**:
    *   **Clutter-Free Design**: Numerical overlays and hover values are displayed in the header area, leaving the graph curve unobstructed.
    *   **Real-Time Marking**: Move quality indicators (Brilliant!!, Great!, Best, Mistake, Miss, Blunder??) appear sequentially as moves are analyzed.
    *   **Stable Orientation**: The graph remains fixed to White-POV (Up = White, Down = Black) regardless of board orientation.
-   **Smart Analysis Status**:
    *   🟢 **Server Analysis**: Deep analysis (Depth 30+) completed and synced to the backend.
    *   🟠 **Local Analysis**: Rapid scan (Depth <30) completed and saved in your browser's `localStorage` or backend.
    *   ▲ **Incomplete**: Local analysis was started but interrupted.
-   **Multi-User Security**: Basic authentication over HTTPS/WSS with SHA-256 hashed usernames, bcrypt password hashes, and CLI user management.

## Setup & Installation

### 1. Prerequisites
-   Docker and Docker Compose
-   Node.js (v22+ recommended, for initial setup, user management, and running tests)

### 2. Initial Configuration
Run the setup command to generate configuration files, install dependencies, and create self-signed SSL certificates:
```bash
make setup
```

Edit `backend/config.json` (created from `backend/config.json.example`) to customize your Chess.com username and engine allocation:

| Key | Description | Default / Example |
|---|---|---|
| `chessComUsername` | Chess.com username to import and auto-analyze | `"YOUR_CHESS_COM_USERNAME"` |
| `timezone` | Display timezone for game timestamps | `"America/Los_Angeles"` |
| `threads` | Total CPU threads for interactive backend engines | `2` (or `8`) |
| `hash` | Total hash memory in MB (8192 recommended for Depth 30) | `512` (or `8192`) |
| `scanDepth` | Depth for rapid interactive background scan | `22` |
| `analysisThreads` | Total CPU threads for the background analysis bot | `4` |
| `analysisDepth` | Target depth for background bot analysis | `30` |
| `analysisIntervalHours` | Polling interval in hours for the analysis bot (falls back to 10 minutes if unset) | `1` |

### 3. User Management
Add or update credentials in `backend/users.json` (there is no default user):
```bash
make add-user user=your_name pass=your_password
# Or run interactively with masked password input:
node backend/manage-users.js
```
Changes to `backend/users.json` are automatically reloaded by the backend without restarting containers.

### 4. Launch
```bash
make build
make up
```
Access the application at `https://localhost:5000`.

## Project Structure

```text
GaffBuster/
├── backend/
│   ├── Dockerfile                # Multi-stage build (base, backend, analysis-bot targets)
│   ├── index.js                  # HTTPS Express server, auth middleware, reverse proxy bootstrap
│   ├── analysis-bot.js           # Parallel background Stockfish worker pool daemon
│   ├── manage-users.js           # Interactive CLI to add/update hashed user credentials
│   ├── hash-passwords.js         # Utility to migrate plaintext users.json entries to hashes
│   ├── routes/
│   │   └── api.js                # Express router for all /api/* endpoints
│   ├── ws/
│   │   └── engine-session.js     # WebSocket Stockfish session and pause-file coordination
│   ├── lib/
│   │   ├── auth.js               # SHA-256 hashing, Basic Auth parsing, async bcrypt, live user store
│   │   ├── eval-utils.js         # UCI info parsing, White-POV conversion, post-processing
│   │   ├── stockfish-process.js  # Process spawn, UCI configuration, 50/50 split, cleanup
│   │   └── storage.js            # Game ID validation, atomic JSON writes, resilient PGN loader
│   └── tests/                    # Backend unit & API integration tests (node --test)
└── frontend/
    ├── Dockerfile                # Multi-stage production build served over HTTPS via vite preview
    ├── src/
    │   ├── App.tsx               # Top-level layout orchestration
    │   ├── types/chess.ts        # Shared strict TypeScript interfaces and domain types
    │   ├── utils/                # Pure evaluation, move quality, cache, and UCI move utilities
    │   ├── hooks/                # useGameState, useAnalysisSocket, and useChessGames
    │   └── components/           # BoardSection, EvaluationBar/Graph, LiveStats, GameReview, TopLines, GameList
    └── tests/                    # Frontend unit tests (node --test)
```

## Development & Testing

Run all unit tests (backend + frontend):
```bash
npm test
```

Run checks individually:
```bash
# Backend tests
cd backend && npm test

# Frontend lint, typecheck, production build, and unit tests
cd frontend && npm run lint && npm run build && npm test
```

## Technology Stack

-   **Frontend**: React 19, TypeScript, Vite, `react-chessboard`, `chess.js`, Recharts
-   **Backend**: Node.js (Express 5), WebSocket (`ws`), Stockfish 18 (UCI)
-   **Security**: HTTP/WS Basic Auth with SHA-256 + bcrypt, Self-signed TLS, API rate limiting
-   **DevOps**: Docker, Docker Compose, GNU Make

## Architecture Notes
1.  **Bot Pause/Resume Coordination**: The analysis bot pauses immediately when a user connects via WebSocket (`backend/results/bot_pause.signal`) to avoid CPU contention, and automatically resumes when the session closes.
2.  **Dynamic Resource Balancing**: Interactive analysis splits threads and hash **50/50** between the main MultiPV engine and the graph scan engine, then upgrades the main engine to **100%** resources once scanning completes.
3.  **Atomic Persistence**: Analysis results and user files are written via temporary files and atomic renames to prevent corruption if a container stops mid-write.
