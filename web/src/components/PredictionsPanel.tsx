'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import type { PredictionResultNotice } from '../hooks/useMatchSocket';
import { ApiError, api } from '../lib/api';
import type {
  OpenPredictionWindow,
  PredictionBucket,
  PredictionRecord,
} from '../lib/types';

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5 runs', hint: 'Tight / wicket' },
  { value: '6-10', label: '6–10 runs', hint: 'Steady scoring' },
  { value: '11+', label: '11+ runs', hint: 'Big hitting' },
];

export function PredictionsPanel({
  matchId = 'demo',
  openWindow,
  lastPredictionResult,
}: {
  matchId?: string;
  openWindow: OpenPredictionWindow | null;
  lastPredictionResult: PredictionResultNotice | null;
}) {
  const { user, token } = useAuth();
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'success'; text: string } | null>(
    null
  );

  const loadMyPredictions = useCallback(async () => {
    if (!token) {
      setPredictions([]);
      return;
    }
    try {
      const data = await api.getMyPredictions(matchId, token);
      setPredictions(data.predictions);
    } catch {
      // Non-fatal background sync
    }
  }, [matchId, token]);

  useEffect(() => {
    void loadMyPredictions();
  }, [loadMyPredictions, lastPredictionResult, openWindow?.cycle, openWindow?.openOver]);

  useEffect(() => {
    setFeedback(null);
  }, [openWindow?.cycle, openWindow?.openInnings, openWindow?.openOver]);

  const activeTarget =
    openWindow && openWindow.openInnings !== null && openWindow.openOver !== null
      ? { innings: openWindow.openInnings, over: openWindow.openOver, cycle: openWindow.cycle }
      : null;

  const existingForOpen = activeTarget
    ? predictions.find(
        (p) =>
          p.cycle === activeTarget.cycle &&
          p.innings === activeTarget.innings &&
          p.over === activeTarget.over
      )
    : undefined;

  async function handlePredict(bucket: PredictionBucket) {
    if (!token || !activeTarget || submitting || existingForOpen) return;

    setFeedback(null);
    setSubmitting(true);

    const tempId = `opt-${Date.now()}`;
    const optimisticPred: PredictionRecord = {
      id: tempId,
      matchId,
      cycle: activeTarget.cycle,
      innings: activeTarget.innings,
      over: activeTarget.over,
      bucket,
      status: 'locked-in',
      points: null,
      createdAt: new Date().toISOString(),
      optimistic: true,
    };

    setPredictions((prev) => [...prev, optimisticPred]);

    try {
      const res = await api.submitPrediction(
        matchId,
        { innings: activeTarget.innings, over: activeTarget.over, bucket },
        token
      );
      setPredictions((prev) => prev.map((p) => (p.id === tempId ? res.prediction : p)));
      setFeedback({
        kind: 'success',
        text: `Locked "${bucket}" for Innings ${activeTarget.innings}, Over ${activeTarget.over}.`,
      });
    } catch (err) {
      setPredictions((prev) => prev.filter((p) => p.id !== tempId));
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Failed to submit prediction. Please try again.';
      setFeedback({ kind: 'error', text: msg });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="panel" aria-label="Over predictions">
      <div className="panel-header">
        <h2 className="panel-title">Over Prediction</h2>
        <span className="status-pill mono" style={{ padding: '2px 8px', fontSize: 11 }}>
          +10 exact · +3 adj
        </span>
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {lastPredictionResult && (
          <div className="alert alert--info" role="status">
            Over {lastPredictionResult.innings}.{lastPredictionResult.over} finished at{' '}
            <strong>{lastPredictionResult.actualRuns} runs</strong> (
            <span className="mono">{lastPredictionResult.bucket}</span>).
          </div>
        )}

        {activeTarget ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '8px 12px',
              borderRadius: 10,
              background: 'var(--bg-void)',
              border: '1px solid var(--border-slate)',
              fontSize: 13.5,
            }}
          >
            <span>
              Open:{' '}
              <strong style={{ color: 'var(--accent-lime)' }}>
                Inn {activeTarget.innings} · Over {activeTarget.over}
              </strong>
            </span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              Locks 1st ball
            </span>
          </div>
        ) : (
          <div className="alert alert--info">
            Innings transition — next prediction window opens shortly.
          </div>
        )}

        {!user ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              padding: '8px 0',
            }}
          >
            <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Sign in to lock predictions and earn leaderboard points.
            </span>
            <Link href="/login" className="btn btn-primary btn-sm">
              Sign In to Predict
            </Link>
          </div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 8,
            }}
          >
            {BUCKETS.map((b) => {
              const selected = existingForOpen?.bucket === b.value;
              const disabled = !activeTarget || submitting || Boolean(existingForOpen);
              return (
                <button
                  key={b.value}
                  type="button"
                  disabled={disabled}
                  onClick={() => void handlePredict(b.value)}
                  className={selected ? 'btn btn-primary' : 'btn'}
                  style={{
                    flexDirection: 'column',
                    minHeight: 62,
                    padding: '8px 6px',
                    borderColor: selected ? 'var(--accent-lime)' : undefined,
                    boxShadow: selected ? '0 0 0 1px rgba(183, 227, 106, 0.5)' : undefined,
                  }}
                >
                  <span style={{ fontSize: 13.5, fontWeight: 700 }}>{b.label}</span>
                  <span style={{ fontSize: 11, opacity: selected ? 0.85 : 0.72 }}>{b.hint}</span>
                </button>
              );
            })}
          </div>
        )}

        {existingForOpen && (
          <div style={{ fontSize: 13, color: 'var(--accent-teal)', fontWeight: 600 }}>
            Your pick for Innings {existingForOpen.innings}, Over {existingForOpen.over}:{' '}
            <strong className="mono">{existingForOpen.bucket}</strong> ({existingForOpen.status})
          </div>
        )}

        {feedback && (
          <div
            className={feedback.kind === 'error' ? 'alert alert--error' : 'alert alert--success'}
            role="status"
          >
            {feedback.text}
          </div>
        )}

        {user && predictions.length > 0 && (
          <div style={{ paddingTop: 10, borderTop: '1px solid rgba(45, 59, 71, 0.65)' }}>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
              Your Cycle #{openWindow?.cycle ?? ''} Picks
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {[...predictions].reverse().slice(0, 6).map((p) => (
                <div
                  key={p.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 13,
                    padding: '7px 10px',
                    borderRadius: 8,
                    background: 'var(--bg-void)',
                    border: '1px solid rgba(45, 59, 71, 0.55)',
                  }}
                >
                  <span>
                    Inn {p.innings} · Ov {p.over}{' '}
                    <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                      [{p.bucket}]
                    </span>
                  </span>
                  <span
                    className="mono"
                    style={{
                      fontWeight: 700,
                      color:
                        p.status === 'scored'
                          ? (p.points ?? 0) > 0
                            ? 'var(--accent-lime)'
                            : 'var(--text-secondary)'
                          : 'var(--accent-teal)',
                    }}
                  >
                    {p.status === 'scored'
                      ? `+${p.points ?? 0} pts`
                      : p.status === 'void'
                        ? 'void'
                        : 'locked-in'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
