-- Blaster — Phase 7 (DESIGN.md §7): operator XP, Prestige, and run context.
-- Purely additive: existing rows and queries keep working.

-- XP + prestige live on the progression row (rank is derived from XP in code)
ALTER TABLE progress
  ADD COLUMN xp       BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN prestige INT    NOT NULL DEFAULT 0;

-- §6.3 / §9.3 — runs carry their district + machine so leaderboards can slice
ALTER TABLE runs
  ADD COLUMN district TEXT,
  ADD COLUMN machine  TEXT;

-- per-district fastest-clear reads
CREATE INDEX runs_district_level_time_idx ON runs (district, level, time_ms);
