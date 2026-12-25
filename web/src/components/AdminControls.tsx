'use client';

import React, { useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { ApiError, api } from '../lib/api';

export function AdminControls({ matchId = 'demo' }: { matchId?: string }) {
  const { user, token } = useAuth();
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  if (!user || user.role !== 'admin' || !token) {
    return null;
  }

  async function runAction(action: 'start' | 'pause' | 'resume' | 'step') {
    if (!token || busy) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const res = await api.simulateAction(matchId, action, token);
      setStatusText(`Simulator: ${res.status} · seq #${res.lastSeq}`);
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Simulate command failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-label="Admin simulator controls">
      <div className="panel-header">
        <h2 className="panel-title">Admin Simulator Controls</h2>
        <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
          admin
        </span>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void runAction('step')}>
            Step 1 Ball
          </button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void runAction('resume')}>
            Resume Loop
          </button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void runAction('pause')}>
            Pause Loop
          </button>
        </div>
        {statusText && (
          <div className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
            {statusText}
          </div>
        )}
        {errMsg && (
          <div className="alert alert--error" role="alert">
            {errMsg}
          </div>
        )}
      </div>
    </section>
  );
}
