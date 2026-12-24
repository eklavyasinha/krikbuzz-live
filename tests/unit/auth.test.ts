import { describe, expect, it } from 'vitest';
import {
  hashPassword,
  signAuthToken,
  verifyAuthToken,
  verifyPassword,
} from '../../server/src/utils/auth.js';
import { SlidingWindowRateLimiter } from '../../server/src/utils/rateLimiter.js';

const SECRET = 'test-secret-with-at-least-32-characters-long';

describe('Auth utilities & rate limiter', () => {
  it('hashes passwords securely and verifies correctly', async () => {
    const hash = await hashPassword('supersecret123');
    expect(hash).not.toBe('supersecret123');
    expect(hash.startsWith('$2')).toBe(true);
    expect(await verifyPassword('supersecret123', hash)).toBe(true);
    expect(await verifyPassword('wrongpassword', hash)).toBe(false);
  });

  it('signs and verifies JWTs and rejects tampered or expired tokens', async () => {
    const token = signAuthToken(
      { id: 'u1', email: 'fan@example.com', name: 'Fan', role: 'fan' },
      SECRET,
      '7d'
    );
    const decoded = verifyAuthToken(token, SECRET);
    expect(decoded).toEqual({
      id: 'u1',
      email: 'fan@example.com',
      name: 'Fan',
      role: 'fan',
    });

    expect(verifyAuthToken(`${token}tamper`, SECRET)).toBeNull();
    expect(verifyAuthToken(token, 'different-secret-that-will-fail-verification')).toBeNull();

    const expired = signAuthToken(
      { id: 'u1', email: 'fan@example.com', name: 'Fan', role: 'fan' },
      SECRET,
      '1ms'
    );
    await new Promise((r) => setTimeout(r, 15));
    expect(verifyAuthToken(expired, SECRET)).toBeNull();
  });

  it('enforces sliding window rate limits accurately', () => {
    const limiter = new SlidingWindowRateLimiter(3, 10_000);
    const t0 = 1_000_000;
    expect(limiter.checkAndConsume('u1', t0).allowed).toBe(true);
    expect(limiter.checkAndConsume('u1', t0 + 100).allowed).toBe(true);
    expect(limiter.checkAndConsume('u1', t0 + 200).allowed).toBe(true);
    const blocked = limiter.checkAndConsume('u1', t0 + 300);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(9);
    // Once window slides past t0, allowed again
    expect(limiter.checkAndConsume('u1', t0 + 10_001).allowed).toBe(true);
    limiter.close();
  });
});
