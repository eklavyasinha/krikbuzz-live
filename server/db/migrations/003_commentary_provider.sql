-- Migration 003: Track per-ball commentary provider and model while keeping commentary_source ('ai' | 'fallback') strict

ALTER TABLE balls
  ADD COLUMN IF NOT EXISTS commentary_provider TEXT,
  ADD COLUMN IF NOT EXISTS commentary_model TEXT;
