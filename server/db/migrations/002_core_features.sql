-- Migration 002: Users, predictions, chat messages, and innings summaries

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS predictions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle INTEGER NOT NULL,
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over INTEGER NOT NULL CHECK (over >= 1 AND over <= 20),
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status TEXT NOT NULL DEFAULT 'locked-in' CHECK (status IN ('locked-in', 'scored', 'void')),
  points INTEGER,
  actual_runs INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  scored_at TIMESTAMPTZ,
  CONSTRAINT uq_predictions_user_match_cycle_innings_over UNIQUE (user_id, match_id, cycle, innings, over)
);

CREATE INDEX IF NOT EXISTS idx_predictions_match_cycle_innings_over
  ON predictions (match_id, cycle, innings, over);

CREATE INDEX IF NOT EXISTS idx_predictions_user_match_cycle
  ON predictions (user_id, match_id, cycle);

CREATE INDEX IF NOT EXISTS idx_predictions_leaderboard
  ON predictions (match_id, cycle, status, points);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  moderation_source TEXT NOT NULL DEFAULT 'ai' CHECK (moderation_source IN ('ai', 'fallback', 'local')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_match_created
  ON chat_messages (match_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS innings_summaries (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle INTEGER NOT NULL,
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  summary TEXT NOT NULL,
  highlights JSONB NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('ai', 'fallback')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_innings_summaries UNIQUE (match_id, cycle, innings)
);
