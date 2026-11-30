# Blaster Server

The standalone backend for **BLASTER**, the demolition game. Node.js + **Fastify** +
**TypeScript**, backed by **PostgreSQL**. It knows nothing about rendering — it is a pure
game-services API: identity, score submission, leaderboards and career progression.

## Why PostgreSQL

Player identity, runs and progression are relational by nature (a run belongs to a player,
a leaderboard is a ranked aggregate over runs), and a game backend needs ACID writes so a
submitted score can never half-apply. PostgreSQL handles ranked reads at this scale with
plain indexes and window aggregates; if the game ever needs real-time boards at massive
scale, the standard evolution is to put Redis sorted sets in front of it as a cache — the
schema here already supports that split.

## Stack

| Layer      | Choice                                | Why                                       |
| ---------- | ------------------------------------- | ----------------------------------------- |
| Runtime    | Node.js 20+ (ESM)                     | required by the brief                     |
| Framework  | Fastify 5 + TypeBox                   | fast, schema-validated routes             |
| Database   | PostgreSQL 16                         | durable relational source of truth        |
| Auth       | JWT (@fastify/jwt), bcrypt hashes     | stateless sessions, guest + registered    |
| Safety     | @fastify/rate-limit, anti-cheat gate  | plausibility-check every submitted run    |

## Quick start

```bash
# 1. configure — then set JWT_SECRET and the DB password in .env
cp .env.example .env

# 2. database (Docker — reads its credentials from .env)
docker compose up -d

# 3. install, migrate, run
npm install
npm run migrate
npm run dev          # → http://localhost:4000
```

No Docker? Point `DATABASE_URL` in `.env` at any PostgreSQL 13+ instance and run
`npm run migrate`.

Verify everything with the built-in end-to-end smoke suite (server must be running):

```bash
npm run smoke
```

## Scripts

| Script              | What it does                                |
| ------------------- | ------------------------------------------- |
| `npm run dev`       | Dev server with reload (tsx watch)          |
| `npm run build`     | Compile TypeScript → `dist/`                |
| `npm start`         | Run the compiled server                     |
| `npm run migrate`   | Apply pending SQL migrations                |
| `npm run smoke`     | End-to-end API smoke tests                  |
| `npm run typecheck` | Strict type-check without emitting          |

## API

All bodies are JSON. Authenticated routes take `Authorization: Bearer <token>`.

### Auth

| Method | Path                 | Body                     | Notes                                  |
| ------ | -------------------- | ------------------------ | -------------------------------------- |
| POST   | `/api/auth/guest`    | `{ handle? }`            | instant guest identity → `{ token }`   |
| POST   | `/api/auth/register` | `{ handle, password }`   | named account (409 if handle taken)    |
| POST   | `/api/auth/login`    | `{ handle, password }`   | → `{ token, player }`                  |
| GET    | `/api/auth/me`       | —                        | player + progression snapshot (auth)   |

### Game

| Method | Path                          | Notes                                             |
| ------ | ----------------------------- | ------------------------------------------------- |
| POST   | `/api/runs`                   | submit `{ level, timeMs, blocksCleared, blocksTotal }` (auth). Returns personal best, rank and the level's top 5. |
| GET    | `/api/leaderboard?level=N`    | fastest clears of level N (each player's best)    |
| GET    | `/api/leaderboard`            | career board — highest level, then total time     |
| GET    | `/api/players/:handle`        | public profile + per-level personal bests         |
| GET    | `/healthz`                    | liveness + DB reachability                        |

### Anti-cheat

Every run is validated server-side before it can rank (`src/lib/anticheat.ts`): plausible
duration bounds, sane block counts, and the game's own 90%-cleared rule. Implausible
submissions get `422` and never touch the board.

## Schema

```
players   id · handle (unique, case-insensitive) · password_hash? · is_guest
runs      player_id → players · level · time_ms · blocks_cleared · blocks_total
progress  player_id → players · highest_level · total_runs · total_time_ms
          · structures_flattened
```

Migrations are forward-only SQL files in `migrations/`, tracked in `schema_migrations`.

## Design notes

- **Separate deployable.** The frontend (`../blaster-app`) talks to this server over HTTP
  only; either side can be deployed, scaled or replaced independently.
- **Guest-first identity.** Players get a JWT with zero friction and can register a named
  account later — scores always attach to a stable player id.
- **Leaderboards are derived, not stored.** A board is "each player's best time per level,
  ranked" — computed from `runs` with covering indexes, so it can never drift out of sync.
- **Progression is transactional.** A run insert and its progression update commit
  atomically; a crash mid-request can't corrupt totals.

## History

- **Built:** June–September 2026 on a local machine, before this repository existed.
- **Published:** 30 November 2026. The history was reconstructed from the
  working tree at import, so timestamps are approximate and normalized —
  they are not a day-by-day record.
