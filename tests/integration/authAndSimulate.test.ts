import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../../server/src/index.js';

describe('Auth, Roles, Admin Seeding & Simulate Contract', () => {
  let srv: RunningServer;
  let baseUrl: string;
  let fanToken: string;
  let adminToken: string;

  beforeAll(async () => {
    srv = await startServer({
      NODE_ENV: 'test',
      PORT: '0',
      DATABASE_URL: undefined,
      DB_DRIVER: 'pglite',
      PGLITE_DATA_DIR: 'memory',
      SIMULATOR_ENABLED: 'false',
      AI_COMMENTARY_PROVIDER: 'disabled',
      JWT_SECRET: 'test-jwt-secret-at-least-32-chars-ok',
      ADMIN_EMAIL: 'admin@krikbuzz.test',
      ADMIN_PASSWORD: 'AdminPassword123!',
      ADMIN_NAME: 'Test Admin',
      DEMO_FAN_EMAIL: 'demofan@krikbuzz.test',
      DEMO_FAN_PASSWORD: 'FanPassword123!',
      LOG_SILENT: 'true',
    });
    baseUrl = `http://127.0.0.1:${srv.port}`;
  });

  afterAll(async () => {
    await srv?.shutdown();
  });

  it('signs up fan, ignores client-supplied role escalation, and rejects duplicate email', async () => {
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'Alice@Example.com',
        password: 'password123',
        name: 'Alice',
        role: 'admin', // Must be ignored!
      }),
    });
    expect(signupRes.status).toBe(201);
    const body = (await signupRes.json()) as {
      token: string;
      user: { id: string; email: string; name: string; role: string };
    };
    expect(body.token.length).toBeGreaterThan(20);
    expect(body.user.email).toBe('alice@example.com');
    expect(body.user.role).toBe('fan');
    fanToken = body.token;

    const dupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'alice@example.com',
        password: 'password123',
        name: 'Alice 2',
      }),
    });
    expect(dupRes.status).toBe(409);
    const dupJson = (await dupRes.json()) as { error: { code: string } };
    expect(dupJson.error.code).toBe('EMAIL_TAKEN');
  });

  it('rejects invalid signup/login inputs and returns generic 401 on wrong credentials', async () => {
    const badRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-email', password: 'short', name: '' }),
    });
    expect(badRes.status).toBe(400);

    const wrongPass = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'wrongpassword' }),
    });
    expect(wrongPass.status).toBe(401);
    const wrongPassJson = (await wrongPass.json()) as { error: { message: string } };

    const unknownEmail = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'wrongpassword' }),
    });
    expect(unknownEmail.status).toBe(401);
    const unknownJson = (await unknownEmail.json()) as { error: { message: string } };
    expect(unknownJson.error.message).toBe(wrongPassJson.error.message);
  });

  it('enforces Bearer token auth and admin role on POST /api/matches/:id/simulate', async () => {
    const noAuth = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: 'POST' });
    expect(noAuth.status).toBe(401);

    const badAuth = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer invalid.jwt.token' },
    });
    expect(badAuth.status).toBe(401);

    const fanAttempt = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    expect(fanAttempt.status).toBe(403);

    // Log in with seeded admin account
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@krikbuzz.test',
        password: 'AdminPassword123!',
      }),
    });
    expect(adminLogin.status).toBe(200);
    const adminData = (await adminLogin.json()) as {
      token: string;
      user: { role: string };
    };
    expect(adminData.user.role).toBe('admin');
    adminToken = adminData.token;

    // Step simulation as admin (default action on empty body)
    const stepRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(stepRes.status).toBe(200);
    const stepJson = (await stepRes.json()) as { status: string; lastSeq: number };
    expect(stepJson.status).toBe('paused');
    expect(stepJson.lastSeq).toBe(1);

    const startRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'start' }),
    });
    expect(startRes.status).toBe(200);
    expect(((await startRes.json()) as { status: string }).status).toBe('running');

    const pauseRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'pause' }),
    });
    expect(pauseRes.status).toBe(200);
    expect(((await pauseRes.json()) as { status: string }).status).toBe('paused');

    const missingMatch = await fetch(`${baseUrl}/api/matches/does-not-exist/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(missingMatch.status).toBe(404);
  });

  it('seeding does not reset admin password on reboot unless RESET_SEED_PASSWORDS=true', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'krikbuzz-seed-'));
    try {
      const s1 = await startServer({
        NODE_ENV: 'test',
        PORT: '0',
        DATABASE_URL: undefined,
        DB_DRIVER: 'pglite',
        PGLITE_DATA_DIR: dir,
        SIMULATOR_ENABLED: 'false',
        AI_COMMENTARY_PROVIDER: 'disabled',
        ADMIN_EMAIL: 'seed@krikbuzz.test',
        ADMIN_PASSWORD: 'OriginalPassword1!',
        LOG_SILENT: 'true',
      });
      await s1.shutdown();

      // Reboot with a different ADMIN_PASSWORD and RESET_SEED_PASSWORDS=false -> original password must remain active
      const s2 = await startServer({
        NODE_ENV: 'test',
        PORT: '0',
        DATABASE_URL: undefined,
        DB_DRIVER: 'pglite',
        PGLITE_DATA_DIR: dir,
        SIMULATOR_ENABLED: 'false',
        AI_COMMENTARY_PROVIDER: 'disabled',
        ADMIN_EMAIL: 'seed@krikbuzz.test',
        ADMIN_PASSWORD: 'ChangedPassword2!',
        RESET_SEED_PASSWORDS: 'false',
        LOG_SILENT: 'true',
      });

      const oldLogin = await fetch(`http://127.0.0.1:${s2.port}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'seed@krikbuzz.test', password: 'OriginalPassword1!' }),
      });
      expect(oldLogin.status).toBe(200);
      await s2.shutdown();

      // Reboot attempting to re-seed the existing admin email as demo fan -> must fail closed
      await expect(
        startServer({
          NODE_ENV: 'test',
          PORT: '0',
          DATABASE_URL: undefined,
          DB_DRIVER: 'pglite',
          PGLITE_DATA_DIR: dir,
          SIMULATOR_ENABLED: 'false',
          AI_COMMENTARY_PROVIDER: 'disabled',
          ADMIN_EMAIL: 'other-admin@krikbuzz.test',
          ADMIN_PASSWORD: 'AdminPassword123!',
          DEMO_FAN_EMAIL: 'seed@krikbuzz.test',
          DEMO_FAN_PASSWORD: 'FanPassword123!',
          LOG_SILENT: 'true',
        })
      ).rejects.toThrow(/role/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns 409 SIMULATE_STEP_SKIPPED when leader lock is held by another runner', async () => {
    await srv.db.query(
      `INSERT INTO simulator_lock (match_id, holder_id, acquired_at, heartbeat_at)
       VALUES ('demo', 'external-leader', NOW(), NOW())
       ON CONFLICT (match_id) DO UPDATE SET holder_id = 'external-leader', acquired_at = NOW(), heartbeat_at = NOW()`
    );

    const skippedRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'step' }),
    });
    expect(skippedRes.status).toBe(409);
    const body = (await skippedRes.json()) as { error: { code: string } };
    expect(body.error.code).toBe('SIMULATE_STEP_SKIPPED');

    await srv.db.query(`DELETE FROM simulator_lock WHERE match_id = 'demo'`);
  });
});
