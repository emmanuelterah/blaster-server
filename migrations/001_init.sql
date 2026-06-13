-- Blaster — initial schema
-- Players, runs (score submissions) and per-player progression.

CREATE TABLE players (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  handle        TEXT NOT NULL,
  password_hash TEXT,
  is_guest      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT handle_len CHECK (char_length(handle) BETWEEN 3 AND 16)
);

-- case-insensitive uniqueness for handles
CREATE UNIQUE INDEX players_handle_lower_idx ON players (LOWER(handle));

CREATE TABLE runs (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  player_id      UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  level          INT  NOT NULL CHECK (level BETWEEN 1 AND 999),
  time_ms        INT  NOT NULL CHECK (time_ms > 0),
  blocks_cleared INT  NOT NULL DEFAULT 0 CHECK (blocks_cleared >= 0),
  blocks_total   INT  NOT NULL DEFAULT 0 CHECK (blocks_total >= blocks_cleared),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- leaderboard reads: fastest times per level
CREATE INDEX runs_level_time_idx ON runs (level, time_ms);
-- personal bests
CREATE INDEX runs_player_level_time_idx ON runs (player_id, level, time_ms);

CREATE TABLE progress (
  player_id            UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  highest_level        INT    NOT NULL DEFAULT 1,
  total_runs           INT    NOT NULL DEFAULT 0,
  total_time_ms        BIGINT NOT NULL DEFAULT 0,
  structures_flattened BIGINT NOT NULL DEFAULT 0,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- career leaderboard reads
CREATE INDEX progress_career_idx ON progress (highest_level DESC, total_time_ms ASC);
