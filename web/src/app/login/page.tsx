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

      <main className="main-container" style={{ maxWidth: 460, marginTop: 28 }}>
        <section className="panel panel-body" aria-label="Sign in">
          <h1 style={{ margin: '0 0 6px', fontSize: 24, fontWeight: 800 }}>Sign In</h1>
          <p style={{ margin: '0 0 18px', fontSize: 14, color: 'var(--text-secondary)' }}>
            Sign in to submit over predictions, chat with fans, and ask the match.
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
              <label htmlFor="login-email" style={{ display: 'block', fontSize: 13, marginBottom: 6 }}>
                Email
              </label>
              <input
                id="login-email"
                className="input"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div>
              <label htmlFor="login-password" style={{ display: 'block', fontSize: 13, marginBottom: 6 }}>
                Password
              </label>
              <input
                id="login-password"
                className="input"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Signing In…' : 'Sign In'}
            </button>
          </form>

          <p style={{ margin: '16px 0 0', fontSize: 14, color: 'var(--text-secondary)' }}>
            New to Krikbuzz Live?{' '}
            <Link href="/signup" style={{ color: 'var(--accent-lime)', fontWeight: 600 }}>
              Create Account
            </Link>
          </p>
        </section>
      </main>
    </div>
  );
}
