'use client';

import Link from 'next/link';
import React, { useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { ApiError, api } from '../lib/api';

const SAMPLE_QUESTIONS = [
  'Who is the top scorer?',
  'Who has the best bowling figures?',
  'What is the current run rate?',
];

export function AskPanel({ matchId = 'demo' }: { matchId?: string }) {
  const { user, token } = useAuth();
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [askedQuestion, setAskedQuestion] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function submitQuestion(qText: string) {
    if (!token || asking) return;
    const trimmed = qText.trim();
    if (!trimmed) {
      setErrorMsg('Enter a question about this match.');
      return;
    }

    setErrorMsg(null);
    setAsking(true);
    try {
      const res = await api.askMatch(matchId, trimmed, token);
      setAskedQuestion(trimmed);
      setAnswer(res.answer);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Unable to answer right now. Please retry.'
      );
    } finally {
      setAsking(false);
    }
  }

  return (
    <section className="panel" aria-label="Ask the match">
      <div className="panel-header">
        <h2 className="panel-title">Ask the Match</h2>
        <span className="mono" style={{ fontSize: 12, color: 'var(--accent-teal)' }}>
          Grounded in ball DB
        </span>
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
          Answers are computed directly from persisted deliveries in the active cycle. Out-of-scope
          or speculative questions are declined.
        </p>

        {!user ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Sign in to ask match statistics questions.
            </span>
            <Link href="/login" className="btn btn-primary btn-sm">
              Sign In to Ask
            </Link>
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {SAMPLE_QUESTIONS.map((sq) => (
                <button
                  key={sq}
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={asking}
                  onClick={() => {
                    setQuestion(sq);
                    void submitQuestion(sq);
                  }}
                >
                  {sq}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitQuestion(question);
              }}
              style={{ display: 'flex', gap: 8 }}
            >
              <label htmlFor="ask-input" className="sr-only">
                Ask a match question
              </label>
              <input
                id="ask-input"
                className="input"
                type="text"
                maxLength={500}
                placeholder="Ask about scores, batters, bowlers, overs…"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={asking}>
                {asking ? 'Checking…' : 'Ask the Match'}
              </button>
            </form>
          </>
        )}

        {errorMsg && (
          <div className="alert alert--error" role="alert">
            {errorMsg}
          </div>
        )}

        {answer && (
          <div
            style={{
              padding: 14,
              borderRadius: 10,
              background: 'var(--bg-void)',
              border: '1px solid var(--border-slate)',
            }}
          >
            {askedQuestion && (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Q: {askedQuestion}
              </div>
            )}
            <div style={{ fontSize: 15, lineHeight: 1.55 }}>{answer}</div>
          </div>
        )}
      </div>
    </section>
  );
}
