'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { ApiError, api } from '../../lib/api';

export default function SignupPage() {
  const router = useRouter();
  const { setSession } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);

    if (!name.trim() || !email.trim() || password.length < 8) {
      setErrorMsg('Enter your name, a valid email, and a password of at least 8 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.signup({
        name: name.trim(),
        email: email.trim(),
        password,
      });
      setSession(res.token, res.user);
      router.push('/');
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to create account.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/" className="brand-mark">
            <span className="brand-dot" aria-hidden="true" />
            <span>KRIKBUZZ LIVE</span>
          </Link>
          <Link href="/" className="btn btn-ghost btn-sm">
            Back to Match
          </Link>
        </div>
      </header>

      <main className="main-container">
        <div className="auth-stage">
          <aside className="auth-showcase" aria-label="Krikbuzz Live fan perks">
            <div>
              <span className="status-pill status-pill--live mono" style={{ marginBottom: 14 }}>
                <span className="status-dot status-dot--live" aria-hidden="true" />
                JOIN THE MATCH DESK
              </span>
              <h1
                className="display-score"
                style={{ fontSize: 38, margin: '10px 0 8px', letterSpacing: '-0.01em' }}
              >
                Predict overs & climb the board.
              </h1>
              <p style={{ margin: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                Score 10 points for exact run-bucket calls and 3 for adjacent overs as each T20
                cycle unfolds live.
              </p>
            </div>

            <ul className="auth-feature-list">
              <li className="auth-feature-item">
                <span className="mono" style={{ color: 'var(--text-primary)', fontWeight: 700 }}>01</span>
                <span>Cycle leaderboard updated in real time as overs complete.</span>
              </li>
              <li className="auth-feature-item">
                <span className="mono" style={{ color: 'var(--team-mar)', fontWeight: 700 }}>02</span>
                <span>AI-moderated live fan chat persisted across page reloads.</span>
              </li>
              <li className="auth-feature-item">
                <span className="mono" style={{ color: 'var(--team-blz)', fontWeight: 700 }}>03</span>
                <span>Instant match Q&A grounded strictly in delivered ball telemetry.</span>
              </li>
            </ul>
          </aside>

          <section className="panel panel-body" aria-label="Create account" style={{ padding: 26 }}>
            <h2 style={{ margin: '0 0 6px', fontSize: 24, fontWeight: 800 }}>Create Account</h2>
            <p style={{ margin: '0 0 18px', fontSize: 14, color: 'var(--text-secondary)' }}>
              Sign up in seconds — role is assigned safely as a fan account.
            </p>

            {errorMsg && (
              <div className="alert alert--error" role="alert" style={{ marginBottom: 14 }}>
                {errorMsg}
              </div>
            )}

            <form
              onSubmit={(e) => void handleSubmit(e)}
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div>
                <label htmlFor="signup-name" style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                  Display Name
                </label>
                <input
                  id="signup-name"
                  className="input"
                  type="text"
                  maxLength={80}
                  autoComplete="name"
                  required
                  placeholder="Cricket Fan"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div>
                <label htmlFor="signup-email" style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                  Email
                </label>
                <input
                  id="signup-email"
                  className="input"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="fan@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label htmlFor="signup-password" style={{ fontSize: 13, fontWeight: 600 }}>
                    Password (min 8 chars)
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ minHeight: 24, fontSize: 11.5, border: 'none' }}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                <input
                  id="signup-password"
                  className="input"
                  type={showPassword ? 'text' : 'password'}
                  minLength={8}
                  autoComplete="new-password"
                  required
                  placeholder="At least 8 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting}
                style={{ minHeight: 44, marginTop: 4 }}
              >
                {submitting ? 'Creating Account…' : 'Create Account'}
              </button>
            </form>

            <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--border-hairline)', fontSize: 13.5, color: 'var(--text-secondary)' }}>
              Already registered?{' '}
              <Link href="/login" style={{ color: 'var(--text-primary)', fontWeight: 700, borderBottom: '1px solid var(--border-strong)' }}>
                Sign in →
              </Link>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
