'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { ApiError, api } from '../../lib/api';

export default function LoginPage() {
  const router = useRouter();
  const { setSession } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);

    if (!email.trim() || !password) {
      setErrorMsg('Enter both email and password.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.login({ email: email.trim(), password });
      setSession(res.token, res.user);
      router.push('/');
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to sign in.');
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
          <aside className="auth-showcase" aria-label="Krikbuzz Live highlights">
            <div>
              <span className="status-pill status-pill--live mono" style={{ marginBottom: 14 }}>
                <span className="status-dot status-dot--live" aria-hidden="true" />
                T20 LIVE MATCH DESK
              </span>
              <h1
                className="display-score"
                style={{ fontSize: 38, margin: '10px 0 8px', letterSpacing: '-0.01em' }}
              >
                Every ball, every over, live.
              </h1>
              <p style={{ margin: 0, fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                Step back into the commentary box with synchronized predictions, moderated chat,
                and verified ball-by-ball statistics.
              </p>
            </div>

            <ul className="auth-feature-list">
              <li className="auth-feature-item">
                <span className="mono" style={{ color: 'var(--text-primary)', fontWeight: 700 }}>01</span>
                <span>Lock next-over scoring predictions before the first delivery is bowled.</span>
              </li>
              <li className="auth-feature-item">
                <span className="mono" style={{ color: 'var(--team-mar)', fontWeight: 700 }}>02</span>
                <span>Ask grounded natural-language questions backed by stored PostgreSQL balls.</span>
              </li>
              <li className="auth-feature-item">
                <span className="mono" style={{ color: 'var(--team-blz)', fontWeight: 700 }}>03</span>
                <span>Zero missed deliveries with WebSocket replay recovery on reconnect.</span>
              </li>
            </ul>
          </aside>

          <section className="panel panel-body" aria-label="Sign in" style={{ padding: 26 }}>
            <h2 style={{ margin: '0 0 6px', fontSize: 24, fontWeight: 800 }}>Welcome back</h2>
            <p style={{ margin: '0 0 18px', fontSize: 14, color: 'var(--text-secondary)' }}>
              Sign in with your email and password to unlock predictions, chat, and Q&A.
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
                <label htmlFor="login-email" style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                  Email
                </label>
                <input
                  id="login-email"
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
                  <label htmlFor="login-password" style={{ fontSize: 13, fontWeight: 600 }}>
                    Password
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
                  id="login-password"
                  className="input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  placeholder="Enter your password"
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
                {submitting ? 'Signing in…' : 'Sign In'}
              </button>
            </form>

            <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--border-hairline)', fontSize: 13.5, color: 'var(--text-secondary)' }}>
              New fan?{' '}
              <Link href="/signup" style={{ color: 'var(--text-primary)', fontWeight: 700, borderBottom: '1px solid var(--border-strong)' }}>
                Create a free account →
              </Link>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
