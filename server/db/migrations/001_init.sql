-- Migration 001: Core match, ball sequence, and simulator leader lock tables
-- Compatible with PostgreSQL 15+ (Supabase Free) and local PGlite test fallback

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('live', 'innings_break', 'completed')),
  cycle INTEGER NOT NULL DEFAULT 1,
  current_innings INTEGER NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2)),
  team_a JSONB NOT NULL,
  team_b JSONB NOT NULL,
  target INTEGER,
  last_seq INTEGER NOT NULL DEFAULT 0,
  score_runs INTEGER NOT NULL DEFAULT 0,
  score_wickets INTEGER NOT NULL DEFAULT 0,
  score_legal_balls INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS balls (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  cycle INTEGER NOT NULL,
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over INTEGER NOT NULL CHECK (over >= 1 AND over <= 20),
  ball_in_over INTEGER NOT NULL CHECK (ball_in_over >= 0 AND ball_in_over <= 6),
  legal_ball BOOLEAN NOT NULL,
  batter TEXT NOT NULL,
  non_striker TEXT NOT NULL,
  bowler TEXT NOT NULL,
  batting_team TEXT NOT NULL,
  runs_off_bat INTEGER NOT NULL DEFAULT 0,
  extras_type TEXT CHECK (extras_type IS NULL OR extras_type IN ('wide', 'no_ball', 'bye', 'leg_bye')),
  extras_runs INTEGER NOT NULL DEFAULT 0,
  total_runs INTEGER NOT NULL DEFAULT 0,
  is_wicket BOOLEAN NOT NULL DEFAULT FALSE,
  wicket_type TEXT,
  player_out TEXT,
  score_runs INTEGER NOT NULL DEFAULT 0,
  score_wickets INTEGER NOT NULL DEFAULT 0,
  score_legal_balls INTEGER NOT NULL DEFAULT 0,
  commentary TEXT,
  commentary_source TEXT CHECK (commentary_source IS NULL OR commentary_source IN ('ai', 'fallback')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_balls_match_seq UNIQUE (match_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_innings_over
  ON balls (match_id, cycle, innings, over);

CREATE INDEX IF NOT EXISTS idx_balls_match_created_at
  ON balls (match_id, created_at);

CREATE TABLE IF NOT EXISTS simulator_lock (
  match_id TEXT PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
  holder_id TEXT NOT NULL,
  acquired_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
