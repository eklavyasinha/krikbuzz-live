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

      <main className="main-container" style={{ maxWidth: 460, marginTop: 28 }}>
        <section className="panel panel-body" aria-label="Create account">
          <h1 style={{ margin: '0 0 6px', fontSize: 24, fontWeight: 800 }}>Create Account</h1>
          <p style={{ margin: '0 0 18px', fontSize: 14, color: 'var(--text-secondary)' }}>
            Create a fan account to predict upcoming overs, chat live, and track leaderboard points.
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
              <label htmlFor="signup-name" style={{ display: 'block', fontSize: 13, marginBottom: 6 }}>
                Display Name
              </label>
              <input
                id="signup-name"
                className="input"
                type="text"
                maxLength={80}
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div>
              <label htmlFor="signup-email" style={{ display: 'block', fontSize: 13, marginBottom: 6 }}>
                Email
              </label>
              <input
                id="signup-email"
                className="input"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div>
              <label htmlFor="signup-password" style={{ display: 'block', fontSize: 13, marginBottom: 6 }}>
                Password (min 8 characters)
              </label>
              <input
                id="signup-password"
                className="input"
                type="password"
                minLength={8}
                autoComplete="new-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Creating Account…' : 'Create Account'}
            </button>
          </form>

          <p style={{ margin: '16px 0 0', fontSize: 14, color: 'var(--text-secondary)' }}>
            Already have an account?{' '}
            <Link href="/login" style={{ color: 'var(--accent-lime)', fontWeight: 600 }}>
              Sign In
            </Link>
          </p>
        </section>
      </main>
    </div>
  );
}
