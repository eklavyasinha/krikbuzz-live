'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import type { PredictionResultNotice } from '../hooks/useMatchSocket';
import { ApiError, api } from '../lib/api';
import type {
  OpenPredictionWindow,
  PredictionBucket,
  PredictionRecord,
} from '../lib/types';

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string; ptsHint: string }> = [
  { value: '0-5', label: '0–5', hint: 'Tight / wicket', ptsHint: '+10 pts exact' },
  { value: '6-10', label: '6–10', hint: 'Steady scoring', ptsHint: '+10 pts exact' },
  { value: '11+', label: '11+', hint: 'Big hitting', ptsHint: '+10 pts exact' },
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
  const latestTokenRef = useRef<string | null>(token);
  latestTokenRef.current = token;

  const loadMyPredictions = useCallback(async () => {
    const reqToken = token;
    if (!reqToken) {
      setPredictions([]);
      return;
    }
    try {
      const data = await api.getMyPredictions(matchId, reqToken);
      if (latestTokenRef.current === reqToken) {
        setPredictions(data.predictions);
      }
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

  const settledMatchForBanner =
    user && lastPredictionResult && openWindow
      ? predictions.find(
          (p) =>
            p.cycle === openWindow.cycle &&
            p.innings === lastPredictionResult.innings &&
            p.over === lastPredictionResult.over &&
            p.status === 'scored'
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
        <h2 className="panel-title">Over Challenge</h2>
        <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          +10 exact · +3 adj
        </span>
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {lastPredictionResult && (
          <div
            key={`res-${lastPredictionResult.innings}-${lastPredictionResult.over}`}
            className={`alert celebrate-banner ${settledMatchForBanner && (settledMatchForBanner.points ?? 0) >= 10 ? 'alert--success' : 'alert--info'}`}
            role="status"
          >
            Innings {lastPredictionResult.innings}, Over {lastPredictionResult.over}:{' '}
            <strong>
              {lastPredictionResult.actualRuns}{' '}
              {lastPredictionResult.actualRuns === 1 ? 'run' : 'runs'}
            </strong>{' '}
            (<span className="mono">{lastPredictionResult.bucket}</span>)
            {user && settledMatchForBanner ? (
              <span className="mono" style={{ fontWeight: 700, marginLeft: 6 }}>
                · You earned +{settledMatchForBanner.points ?? 0} pts!
              </span>
            ) : null}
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
              borderRadius: 8,
              background: 'var(--surface-raised)',
              border: '1px solid var(--border-hairline)',
              fontSize: 13,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <span className="status-dot status-dot--live" aria-hidden="true" />
              <span className="mono" style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)' }}>
                {activeTarget.innings === 1 ? '1ST INNINGS' : '2ND INNINGS'} · OVER {activeTarget.over} OPEN
              </span>
            </span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {existingForOpen ? 'LOCKED IN' : 'Closes 1st ball'}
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
              padding: '6px 0',
            }}
          >
            <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Sign in to lock predictions and earn points.
            </span>
            <Link href="/login" className="btn btn-primary btn-sm">
              Sign In to Predict
            </Link>
          </div>
        ) : (
          <div className="predict-tiles-grid">
            {BUCKETS.map((b) => {
              const selected = existingForOpen?.bucket === b.value;
              const disabled = !activeTarget || submitting || Boolean(existingForOpen);
              return (
                <button
                  key={b.value}
                  type="button"
                  disabled={disabled}
                  onClick={() => void handlePredict(b.value)}
                  className={`predict-tile${selected ? ' predict-tile--selected' : ''}`}
                >
                  <span className="display-score" style={{ fontSize: 22, fontWeight: 800, color: 'var(--text-primary)' }}>
                    {b.label} runs
                  </span>
                  <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{b.hint}</span>
                  <span
                    className="mono"
                    style={{
                      fontSize: 10,
                      marginTop: 2,
                      color: selected ? 'var(--text-primary)' : 'var(--text-muted)',
                      fontWeight: 700,
                    }}
                  >
                    {selected ? 'LOCKED ✓' : b.ptsHint}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {existingForOpen && (
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 600 }}>
            Locked prediction for Inn {existingForOpen.innings}, Over {existingForOpen.over}:{' '}
            <strong className="mono" style={{ color: 'var(--text-primary)' }}>{existingForOpen.bucket}</strong>{' '}
            ({existingForOpen.status === 'locked-in' ? 'locked' : existingForOpen.status})
          </div>
        )}

        {feedback && (
          <div
            className={feedback.kind === 'error' ? 'alert alert--error' : 'alert alert--success celebrate-banner'}
            role="status"
          >
            {feedback.text}
          </div>
        )}

        {user && predictions.length > 0 && (
          <div style={{ paddingTop: 10, borderTop: '1px solid var(--border-hairline)' }}>
            <div className="panel-title" style={{ marginBottom: 8 }}>
              Your Match Picks
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {[...predictions].reverse().slice(0, 5).map((p) => (
                <div
                  key={p.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 12.5,
                    padding: '6px 0',
                    borderBottom: '1px solid var(--border-subtle)',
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
                            ? 'var(--text-primary)'
                            : 'var(--text-muted)'
                          : 'var(--text-secondary)',
                    }}
                  >
                    {p.status === 'scored'
                      ? `+${p.points ?? 0} pts`
                      : p.status === 'void'
                        ? 'void'
                        : 'locked'}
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
